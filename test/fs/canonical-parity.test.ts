import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { App, AssetType, TerraformAsset, TerraformStack, Testing } from "cdktn";
import { AssetStaging, FileSystem } from "../../src";

// Base's fingerprint of a source tree must equal cdktn's canonical hash of the
// tree base stages from it, so adopting cdktn's native asset pipeline later
// does not move asset hashes again.
describe("fingerprint parity with cdktn canonicalAssetHashes", () => {
  let workspace: string;
  let source: string;

  beforeEach(() => {
    workspace = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "canonical-parity-")),
    );
    fs.mkdirSync(path.join(workspace, "shared"));
    fs.writeFileSync(path.join(workspace, "shared", "lib.js"), "exports.v=1;");
    fs.writeFileSync(path.join(workspace, "outside.txt"), "outside");

    source = path.join(workspace, "asset");
    fs.mkdirSync(path.join(source, "node_modules"), { recursive: true });
    fs.mkdirSync(path.join(source, "empty"));
    fs.writeFileSync(path.join(source, "index.js"), "require('shared');\n");
    fs.writeFileSync(path.join(source, "run.sh"), "#!/bin/sh\n");
    fs.chmodSync(path.join(source, "run.sh"), 0o755);
    fs.writeFileSync(path.join(source, "secret.env"), "excluded");
    // external links (materialized by the copy) and an in-root link (kept)
    fs.symlinkSync("../../shared", path.join(source, "node_modules", "shared"));
    fs.symlinkSync("../outside.txt", path.join(source, "outside.txt"));
    fs.symlinkSync("index.js", path.join(source, "alias.js"));
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  function cdktnCanonicalHash(
    dir: string,
    type: AssetType,
    extraHash?: string,
  ): string {
    normalizeLinkModes(dir);
    const app = Testing.stubVersion(
      new App({
        outdir: path.join(workspace, "cdktf.out"),
        context: { canonicalAssetHashes: true },
      }),
    );
    const stack = new TerraformStack(app, "stack");
    return new TerraformAsset(stack, "asset", { path: dir, type, extraHash })
      .assetHash;
  }

  // cdktn frames a link with its lstat mode: always 0777 on Linux, umask-derived
  // on macOS. Base frames links as 0777 everywhere, so give macOS links that mode.
  function normalizeLinkModes(dir: string) {
    if (process.platform !== "darwin") {
      return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        fs.lchmodSync(entryPath, 0o777);
      } else if (entry.isDirectory()) {
        normalizeLinkModes(entryPath);
      }
    }
  }

  test("an AssetStaging hash equals cdktn's ARCHIVE hash of the staged directory", () => {
    const app = Testing.stubVersion(
      new App({
        outdir: path.join(workspace, "cdktf.out"),
        context: { cdktfJsonPath: path.join(workspace, "cdktf.json") },
      }),
    );
    const stack = new TerraformStack(app, "stack");

    const staging = new AssetStaging(stack, "asset", {
      sourcePath: source,
      exclude: ["*.env"],
    });

    // the staged tree really has the shapes this test is about
    const staged = staging.absoluteStagedPath;
    expect(fs.existsSync(path.join(staged, "secret.env"))).toBe(false);
    expect(fs.lstatSync(path.join(staged, "alias.js")).isSymbolicLink()).toBe(
      true,
    );
    expect(
      fs.lstatSync(path.join(staged, "node_modules", "shared")).isDirectory(),
    ).toBe(true);
    expect(fs.statSync(path.join(staged, "run.sh")).mode.toString(8)).toMatch(
      /755$/,
    );

    expect(staging.assetHash).toEqual(
      cdktnCanonicalHash(staged, AssetType.ARCHIVE),
    );
  });

  test("a directory fingerprint equals cdktn's DIRECTORY hash of the copied directory", () => {
    const options = {
      exclude: ["*.env"],
      archive: false,
      extraHash: "build-args",
    };
    const copy = path.join(workspace, "copy");
    FileSystem.copyDirectory(source, copy, options);

    expect(FileSystem.fingerprint(source, options)).toEqual(
      cdktnCanonicalHash(copy, AssetType.DIRECTORY, "build-args"),
    );
  });
});
