import * as fs from "fs";
import * as path from "path";
import { IgnoreStrategy } from "./ignore";
import { CopyOptions, SymlinkFollowMode } from "./options";
import { shouldFollow } from "./utils";

/**
 * One entry of a directory tree as `copyDirectory` writes it.
 * `relPath` is `/`-separated and relative to the copied directory.
 */
export type StagedEntry =
  | { readonly kind: "dir"; readonly relPath: string }
  | {
      readonly kind: "file";
      readonly relPath: string;
      /** Path the bytes and mode are read from (a followed link's target). */
      readonly source: string;
      readonly stat: fs.Stats;
    }
  | {
      readonly kind: "link";
      readonly relPath: string;
      readonly target: string;
      readonly stat: fs.Stats;
    };

/**
 * Walks `srcDir` in sorted order and yields what copying it produces: links
 * are followed or kept per `options.follow`, and excludes match the entry's
 * path inside the copy. Copy and fingerprint share this walk so they cannot drift.
 */
export function* stagedEntries(
  srcDir: string,
  options: CopyOptions = {},
  rootDir: string = srcDir,
): Generator<StagedEntry> {
  const follow = options.follow ?? SymlinkFollowMode.EXTERNAL;
  // Real paths, so a symlinked root does not change which links count as external.
  const realSrc = fs.realpathSync(srcDir);
  const realRoot = fs.realpathSync(rootDir);
  const ignoreStrategy = IgnoreStrategy.fromCopyOptions(options, realRoot);

  yield* walk(realSrc, "");

  function* walk(dir: string, relDir: string): Generator<StagedEntry> {
    for (const name of fs.readdirSync(dir).sort()) {
      const relPath = relDir ? `${relDir}/${name}` : name;
      if (ignoreStrategy.ignores(path.join(realSrc, relPath))) {
        continue;
      }

      let source = path.join(dir, name);
      let stat = fs.lstatSync(source);
      if (stat.isSymbolicLink()) {
        const target = fs.readlinkSync(source);
        const targetPath = path.normalize(path.resolve(dir, target));
        if (!shouldFollow(follow, realRoot, targetPath)) {
          yield { kind: "link", relPath, target, stat };
          continue;
        }
        source = targetPath;
        stat = fs.statSync(targetPath);
      }

      if (stat.isDirectory()) {
        yield { kind: "dir", relPath };
        yield* walk(source, relPath);
      } else if (stat.isFile()) {
        yield { kind: "file", relPath, source, stat };
      }
    }
  }
}
