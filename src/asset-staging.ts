// TerraConstructs-specific asset hashing, layered on top of cdktn's
// TerraformAsset/AssetStaging. Base computes the key itself with
// `FileSystem.fingerprint`, which is cdktn's canonical asset hash (#166), so
// keys do not depend on whether the app enables `canonicalAssetHashes`.
// The "Sha256" names below are historical: the hash is MD5-based.
//
// cdktn's `AssetStaging` defers writing staged content to disk until the
// owning stack's synth-time `onSynthesize` pass, and no longer exposes an
// eagerly-available staged path -- only `TerraformAsset` (which owns and
// drives an internal `AssetStaging`) is a safe public integration point.
// TerraConstructs' `Asset`/`DockerImageAsset` constructs build directly on
// `TerraformAsset`, using `resolveSha256AssetHash` below to compute (and,
// for `OUTPUT` hashing, override after construction) a SHA256 `assetHash`
// instead of cdktn's own MD5 one.

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import {
  AssetHashType,
  AssetPackaging,
  TerraformAsset,
  AssetType,
  BundleResult,
  BundleOutputType,
} from "cdktn";
import type {
  IAsset,
  IAssetBundler,
  BundleOptions,
  IAssetPackaging,
} from "cdktn";
import type { IConstruct } from "constructs";
import { FileSystem, SymlinkFollowMode } from "./fs";
import { scratchDir } from "./private/scratch-dir";

export { AssetPackaging, TerraformAsset, AssetType };
export type { IAssetPackaging };

/**
 * MD5 fold, truncated to 32 and uppercased: #166's (and cdktn's) convention
 * for a hash derived from another value.
 */
function md5Fold(value: string, extra?: string): string {
  const hash = crypto.createHash("md5").update(value);
  if (extra) {
    hash.update(extra);
  }
  return hash.digest("hex").slice(0, 32).toUpperCase();
}

/**
 * A build kept for reuse by later assets with identical inputs.
 */
interface CachedBuild {
  readonly storedPath: string;
  readonly outputType: BundleOutputType;
  /** The `OUTPUT` key of the build, when it was taken. */
  readonly digest?: string;
}

/**
 * Builds kept per construct-tree root (the `App`), so one handler bundled for
 * many functions is built once per synth. Scoped like cdktn core's own source
 * hash cache: a new App, as every synth or watch rebuild makes, starts empty,
 * so an edited source is always rebuilt. `OUTPUT` keys carry no source
 * fingerprint: walking a `NodejsFunction` project root costs more than the
 * build it would save. `SOURCE` keys reuse the source hash already taken.
 */
const buildCachesByRoot = new WeakMap<IConstruct, Map<string, CachedBuild>>();

/**
 * The key a build is cached under, or undefined when it must not be cached.
 *
 * Only a bundler that declares its identity (`bundlerKey`) is cached: without
 * one, two bundlers on the same source (e.g. two symlink follow modes) cannot
 * be told apart. The rest of the key is every input that changes the output
 * or its framing.
 */
function buildCacheKey(
  props: Sha256AssetHashOptions,
  hashType: AssetHashType,
  sourceHash?: string,
): string | undefined {
  const bundler = props.bundler;
  if (!props.scope || bundler?.bundlerKey === undefined) {
    return undefined;
  }
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        bundler.bundlerKey,
        bundler.outputFileName ?? null,
        path.resolve(props.sourcePath),
        props.exclude ?? [],
        props.extraHash ?? null,
        props.archive ?? false,
        props.follow ?? null,
        hashType,
        sourceHash ?? null,
      ]),
    )
    .digest("hex");
}

/**
 * Wraps a user-supplied bundler to reuse an identical earlier build in the
 * same App (see `buildCachesByRoot`) and, for `OUTPUT` hashing, to capture
 * the fingerprint of the produced tree (#166's framing; cdktn's own
 * `assetHash` differs) for the caller to read back once `bundle()` has run.
 */
class CachingBundler implements IAssetBundler {
  public readonly bundlerKey?: string;
  public readonly outputFileName?: string;
  private hash?: string;

  constructor(
    private readonly inner: IAssetBundler,
    private readonly cache?: {
      readonly builds: Map<string, CachedBuild>;
      readonly key: string;
    },
    private readonly capture?: {
      readonly archive: boolean;
      readonly extraHash?: string;
    },
  ) {
    this.outputFileName = inner.outputFileName;
    // cdktn shares keyed `OUTPUT` builds, skipping `bundle()`. Without a cache
    // to read the shared build's hash from, stay keyless so each asset builds.
    this.bundlerKey = capture && !cache ? undefined : inner.bundlerKey;
  }

  /**
   * The `OUTPUT` key of this asset's build. cdktn may share an earlier
   * asset's build without calling `bundle()` here; the key then comes from
   * that build's cache entry.
   */
  public get capturedHash(): string | undefined {
    return this.hash ?? this.cache?.builds.get(this.cache.key)?.digest;
  }

  public bundle(options: BundleOptions): BundleResult {
    const cached = this.cache?.builds.get(this.cache.key);
    if (cached) {
      this.hash = cached.digest;
      // cdktn expects the artifact in the asset's own outputDir.
      const dest =
        cached.outputType === BundleOutputType.FILE
          ? path.join(options.outputDir, path.basename(cached.storedPath))
          : options.outputDir;
      copyVerbatim(cached.storedPath, dest);
      return cached.outputType === BundleOutputType.FILE
        ? BundleResult.file(dest)
        : BundleResult.directory(dest);
    }

    const result = this.inner.bundle(options);
    if (result.isDeclined) {
      return result;
    }

    const produced = result.path!;
    if (this.capture) {
      // Same framing as #166's AssetStaging OUTPUT hash: the produced tree,
      // archive framing when it ships zipped, extraHash folded in.
      this.hash = FileSystem.fingerprint(produced, {
        archive:
          this.capture.archive && result.outputType !== BundleOutputType.FILE,
        extraHash: this.capture.extraHash,
      });
    }

    if (this.cache) {
      // cdktn removes the asset's outputDir once staged, so keep a copy.
      const store = scratchDir("tcons-build-cache-");
      const storedPath =
        result.outputType === BundleOutputType.FILE
          ? path.join(store, path.basename(produced))
          : store;
      copyVerbatim(produced, storedPath);
      this.cache.builds.set(this.cache.key, {
        storedPath,
        outputType: result.outputType!,
        digest: this.hash,
      });
    }
    return result;
  }
}

/**
 * Copy a build as it is, links included, so a reused build stages the bytes
 * the bundler produced.
 */
function copyVerbatim(from: string, to: string): void {
  fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true });
}

/**
 * Wrap `props.bundler` for reuse within the App, when it can be cached.
 */
function cachingBundler(
  props: Sha256AssetHashOptions,
  hashType: AssetHashType,
  sourceHash?: string,
  capture?: { readonly archive: boolean; readonly extraHash?: string },
): CachingBundler {
  const key = buildCacheKey(props, hashType, sourceHash);
  let cache: { builds: Map<string, CachedBuild>; key: string } | undefined;
  if (key !== undefined) {
    const root = props.scope!.node.root;
    let builds = buildCachesByRoot.get(root);
    if (!builds) {
      builds = new Map();
      buildCachesByRoot.set(root, builds);
    }
    cache = { builds, key };
  }
  return new CachingBundler(props.bundler!, cache, capture);
}

/**
 * Inputs needed to resolve an AWS-CDK-compatible SHA256 `assetHash` for a
 * `TerraformAsset`.
 */
export interface Sha256AssetHashOptions {
  readonly sourcePath: string;
  readonly exclude?: string[];
  readonly extraHash?: string;
  readonly assetHash?: string;
  readonly assetHashType?: AssetHashType;
  readonly bundler?: IAssetBundler;
  /**
   * Hash a directory as cdktn's ARCHIVE packaging does (no directory
   * records). Set it when the asset is zipped.
   *
   * @default false
   */
  readonly archive?: boolean;
  /**
   * How the source walk treats symlinks for a `SOURCE` key. Set it to the
   * mode the asset ships its links with.
   *
   * @default SymlinkFollowMode.EXTERNAL
   */
  readonly follow?: SymlinkFollowMode;
  /**
   * The construct the asset belongs to. Its App scopes the build cache: a
   * bundler with a `bundlerKey` builds identical inputs once per App.
   *
   * @default - every asset runs its bundler
   */
  readonly scope?: IConstruct;
}

/**
 * The `assetHash`/`assetHashType`/`bundler` to pass into a `TerraformAsset`,
 * plus a `finalize` hook to call with the constructed asset once it exists
 * (only does anything for `OUTPUT` hashing, where the real SHA256 hash isn't
 * known until the bundler has actually run inside the `TerraformAsset`
 * constructor).
 */
export interface ISha256AssetHashResolution {
  readonly assetHash?: string;
  readonly assetHashType: AssetHashType;
  readonly bundler?: IAssetBundler;
  finalize(asset: IAsset): void;
}

/**
 * Validate props for AWS CDK compatibility.
 */
function validateProps(props: Sha256AssetHashOptions): void {
  const hashType = props.assetHashType;
  if (!hashType) {
    return;
  }
  if (props.assetHash && hashType !== AssetHashType.CUSTOM) {
    throw new Error(
      `Cannot specify \`${hashType}\` for \`assetHashType\` when \`assetHash\` is specified. Use \`AssetHashType.CUSTOM\` or leave undefined.`,
    );
  }
  if (hashType === AssetHashType.OUTPUT && !props.bundler) {
    throw new Error(
      "Cannot use `output` hash type when `bundler` is not specified.",
    );
  }
}

/**
 * Resolve an AWS-CDK-compatible SHA256 `assetHash` (cdktn hashes with MD5 by
 * default) for a `TerraformAsset`, ahead of constructing it.
 */
export function resolveSha256AssetHash(
  props: Sha256AssetHashOptions,
): ISha256AssetHashResolution {
  validateProps(props);

  const hashType =
    props.assetHashType ??
    (props.assetHash ? AssetHashType.CUSTOM : AssetHashType.SOURCE);

  if (hashType === AssetHashType.OUTPUT && props.bundler) {
    const capturing = cachingBundler(props, AssetHashType.OUTPUT, undefined, {
      archive: props.archive ?? false,
      extraHash: props.extraHash,
    });
    return {
      assetHashType: AssetHashType.OUTPUT,
      bundler: capturing,
      finalize: (asset) => {
        if (capturing.capturedHash) {
          Object.defineProperty(asset, "assetHash", {
            value: capturing.capturedHash,
            writable: false,
            enumerable: true,
            configurable: true,
          });
        }
      },
    };
  }

  if (hashType === AssetHashType.CUSTOM) {
    if (!props.assetHash) {
      throw new Error(
        "`assetHash` must be specified when `assetHashType` is set to `AssetHashType.CUSTOM`.",
      );
    }
    return {
      assetHash: md5Fold(props.assetHash, props.bundler?.bundlerKey),
      assetHashType: AssetHashType.CUSTOM,
      bundler: props.bundler,
      finalize: () => {},
    };
  }

  // SOURCE (default): hash the source for AWS CDK compatibility. The
  // bundler (if any) still runs, deferred, when the asset stages.
  const sourcePath = path.resolve(props.sourcePath);
  const sourceHash = FileSystem.fingerprint(sourcePath, {
    exclude: props.exclude,
    extraHash: props.extraHash,
    archive: props.archive ?? false,
    follow: props.follow,
  });
  return {
    // A deferred bundler's identity can only reach the key by folding it in.
    assetHash: props.bundler?.bundlerKey
      ? md5Fold(sourceHash, props.bundler.bundlerKey)
      : sourceHash,
    assetHashType: AssetHashType.CUSTOM,
    // The deferred build is keyed on the source hash taken above.
    bundler: props.bundler
      ? cachingBundler(props, AssetHashType.SOURCE, sourceHash)
      : undefined,
    finalize: () => {},
  };
}
