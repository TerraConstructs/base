import * as crypto from "crypto";
import * as fs from "fs";
import { FingerprintOptions } from "./options";
import { StagedEntry, stagedEntries } from "./staged-tree";

// cdktn's canonical asset hash (`canonicalAssetHashes`), taken over the tree
// as `copyDirectory` stages it, so the hash covers exactly what is shipped and
// equals what cdktn computes for that staged tree.

const HASH_LEN = 32;
const PERM_MASK = 0o7777;
const READ_CHUNK = 64 * 1024;

/**
 * Clears the fingerprint cache.
 *
 * @deprecated no-op: file contents are no longer cached between fingerprints.
 */
export function clearLargeFileFingerprintCache() {
  // no-op
}

/**
 * Produces fingerprint based on the contents of a single file or an entire directory tree.
 *
 * Equals cdktn's canonical asset hash of the directory as `copyDirectory`
 * stages it: symlinks are followed per `options.follow`, excluded entries are
 * left out, and every entry is framed with its relative path and mode.
 *
 * The fingerprint will also include an extra string if defined in `options.extraHash`.
 *
 * @param fileOrDirectory The directory or file to fingerprint
 * @param options Fingerprinting options
 */
export function fingerprint(
  fileOrDirectory: string,
  options: FingerprintOptions = {},
) {
  const hash = crypto.createHash("md5");
  const rootStat = fs.statSync(fileOrDirectory);

  if (rootStat.isDirectory()) {
    for (const entry of stagedEntries(fileOrDirectory, options)) {
      hashEntry(hash, entry, options.archive ?? false);
    }
  } else if (rootStat.isFile()) {
    hashEntry(
      hash,
      { kind: "file", relPath: "", source: fileOrDirectory, stat: rootStat },
      false,
    );
  } else {
    throw new Error(
      `Unable to hash ${fileOrDirectory}: it is neither a file nor a directory`,
    );
  }

  const baseHash = hash.digest("hex").slice(0, HASH_LEN).toUpperCase();
  if (!options.extraHash) {
    return baseHash;
  }

  return crypto
    .createHash("md5")
    .update(baseHash)
    .update(options.extraHash)
    .digest("hex")
    .slice(0, HASH_LEN)
    .toUpperCase();
}

function hashEntry(hash: crypto.Hash, entry: StagedEntry, archive: boolean) {
  switch (entry.kind) {
    case "dir":
      // A zip archive carries no directory entries, so its hash omits them too.
      if (!archive) {
        hash.update(`D ${entry.relPath}\0`);
      }
      return;
    case "link": {
      const target = Buffer.from(entry.target);
      hash.update(
        `L ${permissions(entry.stat)} ${entry.relPath}\0${target.length}\0`,
      );
      hash.update(target);
      return;
    }
    case "file": {
      hash.update(
        `F ${permissions(entry.stat)} ${entry.relPath}\0${entry.stat.size}\0`,
      );
      hashFileContents(hash, entry.source);
      return;
    }
  }
}

// Octal permission bits, as cdktn preserves them in the zip it packs.
function permissions(stat: fs.Stats): string {
  // eslint-disable-next-line no-bitwise
  return (stat.mode & PERM_MASK).toString(8);
}

// Streamed rather than read whole, so multi-GB files in Docker contexts hash fine.
function hashFileContents(hash: crypto.Hash, file: string) {
  const fd = fs.openSync(file, "r");
  try {
    const buffer = Buffer.alloc(READ_CHUNK);
    let read: number;
    while ((read = fs.readSync(fd, buffer, 0, READ_CHUNK, null)) !== 0) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Content hash of a single file.
 *
 * @deprecated use `fingerprint()`. Kept for existing call sites that only
 * need a plain content digest.
 */
export function contentFingerprint(file: string): string {
  return crypto.createHash("md5").update(fs.readFileSync(file)).digest("hex");
}
