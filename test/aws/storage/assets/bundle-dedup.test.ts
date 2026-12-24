import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { App, BundleResult, Testing } from "cdktn";
import type { BundleOptions, IAssetBundler } from "cdktn";
import { AssetHashType } from "../../../../src";
import { resolveSha256AssetHash } from "../../../../src/asset-staging";
import { AwsStack } from "../../../../src/aws/aws-stack";
import { Asset } from "../../../../src/aws/storage/assets";

// One handler bundled for many functions must be built once per app, and
// only when the bundler declares its identity (`bundlerKey`).
describe("bundled assets with identical inputs", () => {
  let workspace: string;
  let source: string;
  let outdir: string;

  beforeEach(() => {
    workspace = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), "bundle-dedup-")),
    );
    outdir = path.join(workspace, "cdktf.out");
    source = path.join(workspace, "handler");
    fs.mkdirSync(source);
    fs.writeFileSync(path.join(source, "index.ts"), "export const v = 1;\n");
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  function makeStack(id = "stack") {
    const app = Testing.stubVersion(new App({ outdir, stackTraces: false }));
    return { app, stack: new AwsStack(app, id) };
  }

  /** A bundler that "compiles" index.ts by copying it, counting its runs. */
  function copyBundler(bundlerKey?: string) {
    const runs: string[] = [];
    const bundler: IAssetBundler = {
      bundlerKey,
      bundle(options: BundleOptions) {
        runs.push(options.source);
        fs.copyFileSync(
          path.join(options.source, "index.ts"),
          path.join(options.outputDir, "index.js"),
        );
        return BundleResult.directory(options.outputDir);
      },
    };
    return { bundler, runs };
  }

  /** The staged zip; names are stored uncompressed, so they can be read. */
  function stagedZip(stack: AwsStack, asset: Asset): Buffer {
    return fs.readFileSync(
      path.join(outdir, "stacks", stack.node.id, asset.assetPath),
    );
  }

  test.each([AssetHashType.OUTPUT, AssetHashType.SOURCE])(
    "a keyed %s bundler runs once and every asset stages its output",
    (assetHashType) => {
      const { app, stack } = makeStack();
      const { bundler, runs } = copyBundler("copy-v1");
      const assets = [0, 1, 2].map(
        (i) =>
          new Asset(stack, `Asset${i}`, {
            path: source,
            assetHashType,
            bundler,
          }),
      );
      app.synth();

      expect(runs).toHaveLength(1);
      expect(new Set(assets.map((a) => a.assetHash)).size).toBe(1);
      const first = stagedZip(stack, assets[0]);
      expect(first.includes("index.js")).toBe(true);
      expect(first.includes("index.ts")).toBe(false);
      for (const asset of assets.slice(1)) {
        expect(stagedZip(stack, asset).equals(first)).toBe(true);
      }
    },
  );

  test("a keyed bundler runs once for assets in different stacks", () => {
    const app = Testing.stubVersion(new App({ outdir, stackTraces: false }));
    const { bundler, runs } = copyBundler("copy-v1");
    const stacks = [new AwsStack(app, "one"), new AwsStack(app, "two")];
    const assets = stacks.map(
      (stack) =>
        new Asset(stack, "Asset", {
          path: source,
          assetHashType: AssetHashType.OUTPUT,
          bundler,
        }),
    );
    app.synth();

    expect(runs).toHaveLength(1);
    expect(assets[1].assetHash).toEqual(assets[0].assetHash);
    expect(
      stagedZip(stacks[1], assets[1]).equals(stagedZip(stacks[0], assets[0])),
    ).toBe(true);
  });

  // cdktn may share a keyed build between assets, calling only the first
  // asset's bundler.
  test("an asset whose bundler is never called gets the shared build's hash", () => {
    const { stack } = makeStack();
    const { bundler } = copyBundler("copy-v1");
    const resolve = () =>
      resolveSha256AssetHash({
        scope: stack,
        sourcePath: source,
        assetHashType: AssetHashType.OUTPUT,
        bundler,
      });
    const [built, shared] = [resolve(), resolve()];
    const outputDir = path.join(workspace, "output");
    fs.mkdirSync(outputDir);
    built.bundler!.bundle({ source, outputDir });

    const assets = [built, shared].map((resolution) => {
      const asset = { assetHash: "cdktn-hash" };
      resolution.finalize(asset);
      return asset;
    });

    expect(assets[0].assetHash).not.toBe("cdktn-hash");
    expect(assets[1].assetHash).toBe(assets[0].assetHash);
  });

  test("an edited source is bundled again by the next app", () => {
    const { bundler, runs } = copyBundler("copy-v1");
    const first = makeStack();
    const before = new Asset(first.stack, "Asset", {
      path: source,
      assetHashType: AssetHashType.OUTPUT,
      bundler,
    });
    first.app.synth();

    fs.writeFileSync(path.join(source, "index.ts"), "export const v = 2;\n");
    const second = makeStack();
    const after = new Asset(second.stack, "Asset", {
      path: source,
      assetHashType: AssetHashType.OUTPUT,
      bundler,
    });
    second.app.synth();

    expect(runs).toHaveLength(2);
    expect(after.assetHash).not.toEqual(before.assetHash);
  });

  test("a bundler without a bundlerKey runs for every asset", () => {
    const { app, stack } = makeStack();
    const { bundler, runs } = copyBundler(undefined);
    for (const i of [0, 1, 2]) {
      new Asset(stack, `Asset${i}`, {
        path: source,
        assetHashType: AssetHashType.OUTPUT,
        bundler,
      });
    }
    app.synth();

    expect(runs).toHaveLength(3);
  });

  test("bundlers with different bundlerKeys do not share a build", () => {
    const { app, stack } = makeStack();
    const a = copyBundler("copy-v1");
    const b = copyBundler("copy-v2");
    new Asset(stack, "A", {
      path: source,
      assetHashType: AssetHashType.OUTPUT,
      bundler: a.bundler,
    });
    new Asset(stack, "B", {
      path: source,
      assetHashType: AssetHashType.OUTPUT,
      bundler: b.bundler,
    });
    app.synth();

    expect(a.runs).toHaveLength(1);
    expect(b.runs).toHaveLength(1);
  });

  test("a different exclude is bundled separately", () => {
    fs.writeFileSync(path.join(source, "extra.ts"), "export const x = 1;\n");
    const { app, stack } = makeStack();
    const { bundler, runs } = copyBundler("copy-v1");
    new Asset(stack, "All", {
      path: source,
      assetHashType: AssetHashType.OUTPUT,
      bundler,
    });
    new Asset(stack, "Filtered", {
      path: source,
      assetHashType: AssetHashType.OUTPUT,
      exclude: ["extra.ts"],
      bundler,
    });
    app.synth();

    expect(runs).toHaveLength(2);
  });
});
