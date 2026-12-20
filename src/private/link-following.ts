import { DereferenceBundler, SymlinkFollow } from "@cdktn/bundler-dereference";
import { AssetHashType } from "cdktn";
import type { IAssetBundler } from "cdktn";
import { SymlinkFollowMode } from "../fs/options";

/**
 * How an asset that has no bundler of its own ships its symlinks.
 */
export interface LinkFollowing {
  /** The bundler that ships the links followed, if any link is followed. */
  readonly bundler?: IAssetBundler;
  /** The hash type the asset should use with it. */
  readonly assetHashType?: AssetHashType;
}

/**
 * Follow symlinks in an unbundled directory asset the way base's own staging
 * copy did before the cdktn pipeline: cdktn core keeps every link as a link,
 * so links are followed by `@cdktn/bundler-dereference` instead.
 *
 * An asset takes one bundler, so an asset with its own bundler (for example
 * `NodejsFunction`'s esbuild) is left alone. Unless the asset pins its key,
 * it is keyed on the dereferenced output (`OUTPUT`): the key then describes
 * the tree that ships, as #166's fingerprint did.
 */
export function linkFollowing(options: {
  readonly follow?: SymlinkFollowMode;
  readonly isDirectory: boolean;
  readonly bundler?: IAssetBundler;
  readonly assetHash?: string;
  readonly assetHashType?: AssetHashType;
}): LinkFollowing {
  if (options.bundler || !options.isDirectory) {
    return {
      bundler: options.bundler,
      assetHashType: options.assetHashType,
    };
  }
  const follow = toDereferenceMode(
    options.follow ?? SymlinkFollowMode.EXTERNAL,
  );
  if (follow === undefined) {
    return { assetHashType: options.assetHashType };
  }
  return {
    bundler: new DereferenceBundler({ follow }),
    assetHashType:
      options.assetHashType ??
      (options.assetHash ? AssetHashType.CUSTOM : AssetHashType.OUTPUT),
  };
}

function toDereferenceMode(mode: SymlinkFollowMode): SymlinkFollow | undefined {
  switch (mode) {
    case SymlinkFollowMode.NEVER:
      return undefined;
    case SymlinkFollowMode.EXTERNAL:
      return SymlinkFollow.EXTERNAL;
    case SymlinkFollowMode.ALWAYS:
      return SymlinkFollow.ALWAYS;
    case SymlinkFollowMode.BLOCK_EXTERNAL:
      throw new Error(
        "SymlinkFollowMode.BLOCK_EXTERNAL is not supported on the cdktn asset pipeline: @cdktn/bundler-dereference follows external links (EXTERNAL) or all links (ALWAYS). Use NEVER, EXTERNAL or ALWAYS.",
      );
    default:
      throw new Error(`Unknown symlink follow mode: ${String(mode)}`);
  }
}
