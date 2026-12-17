// TerraConstructs-specific staging tests
// Asset staging itself is tested in cdktn (packages/cdktn/test/asset-staging.test.ts).
//
// This file only tests TerraConstructs-specific behavior:
// 1. The asset key `resolveSha256AssetHash` computes: base's canonical
//    fingerprint, pinned to the keys #166's AssetStaging produced
// 2. Custom hash handling
// 3. The OUTPUT-hash bundler dedup cache

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { App, BundleResult, Testing } from "cdktn";
import {
  AssetHashType,
  AssetType,
  FileSystem,
  StackBase,
  TerraformAsset,
  resolveSha256AssetHash,
} from "../src";

class MyStack extends StackBase {}

const TEST_OUTDIR = path.join(__dirname, "cdk.out");
const TEST_APPDIR = path.join(__dirname, "fixtures", "app");
const TEST_STAGING_DIR = path.join(TEST_APPDIR, "cdktf.out", "assets");

const FIXTURE_TEST1_DIR = path.join(__dirname, "fs", "fixtures", "test1");
// The keys #166's AssetStaging gave this fixture (ZIP_DIRECTORY, archive framing)
const FIXTURE_TEST1_HASH = "49A846616BFA714D4B9E01C174BD9081";
const FIXTURE_TEST1_EXTRA_HASH = "C5EBF4B80E7334D68E005E6CE4B9063E";
const CUSTOM_HASH = "C11468A636006F7D2BCB6E5227F78C74"; // md5 of 'my-custom-hash'

describe("TerraConstructs asset hashing", () => {
  let stack: MyStack;
  let app: App;

  beforeEach(() => {
    if (fs.existsSync(TEST_OUTDIR)) {
      fs.rmSync(TEST_OUTDIR, { recursive: true, force: true });
    }
    app = Testing.stubVersion(
      new App({
        outdir: TEST_OUTDIR,
        stackTraces: false,
      }),
    );
    stack = new MyStack(app, "TestStack");
  });

  afterEach(() => {
    // Cleanup
    if (fs.existsSync(TEST_STAGING_DIR)) {
      fs.rmSync(TEST_STAGING_DIR, { recursive: true, force: true });
    }
  });

  describe("asset key (same as #166)", () => {
    test("a zipped directory keeps #166's key", () => {
      const resolved = resolveSha256AssetHash({
        sourcePath: FIXTURE_TEST1_DIR,
        archive: true,
      });

      expect(resolved.assetHash).toEqual(FIXTURE_TEST1_HASH);
      expect(resolved.assetHashType).toEqual(AssetHashType.CUSTOM);
    });

    test("extraHash keeps #166's key", () => {
      const withExtra = resolveSha256AssetHash({
        sourcePath: FIXTURE_TEST1_DIR,
        archive: true,
        extraHash: "boom",
      });

      expect(withExtra.assetHash).toEqual(FIXTURE_TEST1_EXTRA_HASH);
    });

    test("a custom hash keeps #166's key", () => {
      const resolved = resolveSha256AssetHash({
        sourcePath: FIXTURE_TEST1_DIR,
        assetHash: "my-custom-hash",
        assetHashType: AssetHashType.CUSTOM,
      });

      expect(resolved.assetHash).toEqual(CUSTOM_HASH);
    });

    test("a deferred bundler's key changes the SOURCE key", () => {
      const bundler = (bundlerKey: string) => ({
        bundlerKey,
        bundle: () => BundleResult.declined(),
      });
      const hashWith = (key: string) =>
        resolveSha256AssetHash({
          sourcePath: FIXTURE_TEST1_DIR,
          archive: true,
          bundler: bundler(key),
        }).assetHash;

      expect(hashWith("a")).not.toEqual(hashWith("b"));
      expect(hashWith("a")).not.toEqual(FIXTURE_TEST1_HASH);
    });
  });

  describe("OUTPUT hash type caching", () => {
    test("dedups an identical bundle and keys both assets on the output", () => {
      const fingerPrintSpy = jest.spyOn(FileSystem, "fingerprint");

      const bundle = jest.fn((options: { outputDir: string }) => {
        fs.writeFileSync(
          path.join(options.outputDir, "bundle.js"),
          "bundled content",
        );
        return BundleResult.directory(options.outputDir);
      });
      const fakeBundler = { bundlerKey: "test-bundler", bundle };

      // WHEN - resolve the hash (and wrap the bundler) for two identical
      // assets, then let each eagerly bundle via its own TerraformAsset.
      const resolved1 = resolveSha256AssetHash({
        sourcePath: FIXTURE_TEST1_DIR,
        assetHashType: AssetHashType.OUTPUT,
        bundler: fakeBundler,
      });
      const asset1 = new TerraformAsset(stack, "Asset1", {
        path: FIXTURE_TEST1_DIR,
        type: AssetType.DIRECTORY,
        assetHashType: resolved1.assetHashType,
        bundler: resolved1.bundler,
      });
      resolved1.finalize(asset1);

      const resolved2 = resolveSha256AssetHash({
        sourcePath: FIXTURE_TEST1_DIR,
        assetHashType: AssetHashType.OUTPUT,
        bundler: fakeBundler,
      });
      const asset2 = new TerraformAsset(stack, "Asset2", {
        path: FIXTURE_TEST1_DIR,
        type: AssetType.DIRECTORY,
        assetHashType: resolved2.assetHashType,
        bundler: resolved2.bundler,
      });
      resolved2.finalize(asset2);

      // THEN - the real bundler only ran once (second instance hit the
      // cache), but both ended up with the key of the bundled output.
      expect(bundle).toHaveBeenCalledTimes(1);
      expect(asset1.assetHash).toEqual(asset2.assetHash);
      const output = fs.mkdtempSync(path.join(os.tmpdir(), "expected-"));
      fs.writeFileSync(path.join(output, "bundle.js"), "bundled content");
      expect(asset1.assetHash).toEqual(FileSystem.fingerprint(output));
      expect(fingerPrintSpy.mock.calls.length).toBeGreaterThan(0);
    });
  });

  describe("TerraformAsset.path AWS CDK compatibility", () => {
    test("path is relative and includes the asset key", () => {
      // WHEN
      const resolved = resolveSha256AssetHash({
        sourcePath: FIXTURE_TEST1_DIR,
      });
      const asset = new TerraformAsset(stack, "Asset", {
        path: FIXTURE_TEST1_DIR,
        type: AssetType.DIRECTORY,
        assetHash: resolved.assetHash,
        assetHashType: resolved.assetHashType,
      });

      // THEN
      expect(asset.path).toContain("assets");
      expect(asset.path).toContain(resolved.assetHash!);
      expect(path.isAbsolute(asset.path)).toBe(false);
    });
  });

  describe("validation", () => {
    test("throws with assetHash and non-CUSTOM hash type", () => {
      expect(() => {
        resolveSha256AssetHash({
          sourcePath: FIXTURE_TEST1_DIR,
          assetHash: "custom",
          assetHashType: AssetHashType.SOURCE,
        });
      }).toThrow(/Cannot specify.*source.*when.*assetHash.*specified/);
    });

    test("throws with CUSTOM hash type but no assetHash", () => {
      expect(() => {
        resolveSha256AssetHash({
          sourcePath: FIXTURE_TEST1_DIR,
          assetHashType: AssetHashType.CUSTOM,
        });
      }).toThrow(/assetHash.*must be specified/);
    });

    test("throws with OUTPUT hash type and no bundler", () => {
      expect(() => {
        resolveSha256AssetHash({
          sourcePath: FIXTURE_TEST1_DIR,
          assetHashType: AssetHashType.OUTPUT,
        });
      }).toThrow(/Cannot use.*output.*when.*bundler.*not specified/);
    });
  });
});
