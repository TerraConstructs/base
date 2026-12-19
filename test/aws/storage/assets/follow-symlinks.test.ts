import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { App, AssetType, TerraformAsset, TerraformStack, Testing } from "cdktn";
import { FileSystem, SymlinkFollowMode } from "../../../../src";
import { AwsStack } from "../../../../src/aws/aws-stack";
import { Asset } from "../../../../src/aws/storage/assets";
import { DockerImageAsset } from "../../../../src/aws/storage/assets/image-asset";

// cdktn core keeps every symlink as a link. Base's `followSymlinks` (default
// EXTERNAL) is honoured through @cdktn/bundler-dereference for `Asset`, and by
// base's own Docker-ignore copy for `DockerImageAsset`.
describe("followSymlinks on the cdktn asset pipeline", () => {
  let workspace: string;
  let source: string;
  let outdir: string;

  beforeEach(() => {
    workspace = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "follow-symlinks-")),
    );
    outdir = path.join(workspace, "cdktf.out");
    fs.mkdirSync(path.join(workspace, "shared"));
    fs.writeFileSync(path.join(workspace, "shared", "lib.js"), "exports.v=1;");

    source = path.join(workspace, "asset");
    fs.mkdirSync(path.join(source, "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(source, "index.js"), "require('shared');\n");
    fs.writeFileSync(path.join(source, "Dockerfile"), "FROM scratch\n");
    // an external link (like a pnpm workspace package) and an in-root link
    fs.symlinkSync("../../shared", path.join(source, "node_modules", "shared"));
    fs.symlinkSync("index.js", path.join(source, "alias.js"));
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  function makeStack(context: Record<string, unknown> = {}) {
    const app = Testing.stubVersion(
      new App({ outdir, stackTraces: false, context }),
    );
    return { app, stack: new AwsStack(app, "stack") };
  }

  function stagedImageDir(stack: AwsStack, image: DockerImageAsset): string {
    return path.join(outdir, "stacks", stack.node.id, image.assetPath);
  }

  test("an external link ships as its target, an in-root link as a link", () => {
    const { app, stack } = makeStack();
    const image = new DockerImageAsset(stack, "Image", { directory: source });
    app.synth();

    const staged = stagedImageDir(stack, image);
    const shared = path.join(staged, "node_modules", "shared");
    expect(fs.lstatSync(shared).isDirectory()).toBe(true);
    expect(fs.readFileSync(path.join(shared, "lib.js"), "utf-8")).toEqual(
      "exports.v=1;",
    );
    expect(fs.lstatSync(path.join(staged, "alias.js")).isSymbolicLink()).toBe(
      true,
    );
  });

  test("NEVER ships every link as a link", () => {
    const { app, stack } = makeStack();
    const image = new DockerImageAsset(stack, "Image", {
      directory: source,
      followSymlinks: SymlinkFollowMode.NEVER,
    });
    app.synth();

    const staged = stagedImageDir(stack, image);
    expect(
      fs
        .lstatSync(path.join(staged, "node_modules", "shared"))
        .isSymbolicLink(),
    ).toBe(true);
  });

  test("a zipped asset's key is cdktn's ARCHIVE hash of the tree that ships", () => {
    const { stack } = makeStack();
    const asset = new Asset(stack, "Asset", { path: source });

    const expected = path.join(workspace, "expected");
    FileSystem.copyDirectory(source, expected);
    // cdktn frames a link with its lstat mode, umask-derived on macOS; base
    // frames links as 0777 everywhere.
    if (process.platform === "darwin") {
      fs.lchmodSync(path.join(expected, "alias.js"), 0o777);
    }
    const app = Testing.stubVersion(
      new App({
        outdir: path.join(workspace, "canonical.out"),
        context: { canonicalAssetHashes: true },
      }),
    );
    const canonical = new TerraformAsset(
      new TerraformStack(app, "canonical"),
      "asset",
      { path: expected, type: AssetType.ARCHIVE },
    ).assetHash;

    expect(asset.assetHash).toEqual(canonical);
  });

  test("an external link synths under canonicalAssetHashes", () => {
    const { app, stack } = makeStack({ canonicalAssetHashes: true });
    new Asset(stack, "Asset", { path: source });

    expect(() => app.synth()).not.toThrow();
  });

  test("NEVER leaves the external link to core, which rejects it under canonicalAssetHashes", () => {
    const { app, stack } = makeStack({ canonicalAssetHashes: true });
    new Asset(stack, "Asset", {
      path: source,
      followSymlinks: SymlinkFollowMode.NEVER,
    });

    expect(() => app.synth()).toThrow();
  });

  test("EXTERNAL and ALWAYS on the same source ship different trees", () => {
    const { stack } = makeStack();
    const external = new Asset(stack, "External", {
      path: source,
      followSymlinks: SymlinkFollowMode.EXTERNAL,
    });
    const always = new Asset(stack, "Always", {
      path: source,
      followSymlinks: SymlinkFollowMode.ALWAYS,
    });

    // ALWAYS dereferences the in-root alias.js link; EXTERNAL keeps it.
    expect(always.assetHash).not.toEqual(external.assetHash);
  });

  test("a later synth in the same process sees an edited source", () => {
    const first = new Asset(makeStack().stack, "Asset", { path: source });
    fs.writeFileSync(path.join(workspace, "shared", "lib.js"), "exports.v=2;");
    const second = new Asset(makeStack().stack, "Asset", { path: source });

    expect(second.assetHash).not.toEqual(first.assetHash);
  });

  test("BLOCK_EXTERNAL is rejected", () => {
    const { stack } = makeStack();
    expect(
      () =>
        new Asset(stack, "Asset", {
          path: source,
          followSymlinks: SymlinkFollowMode.BLOCK_EXTERNAL,
        }),
    ).toThrow(/BLOCK_EXTERNAL is not supported/);
  });
});
