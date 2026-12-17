// https://github.com/aws/aws-cdk/blob/v2.186.0/packages/aws-cdk-lib/core/lib/fs/index.ts

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { copyDirectory } from "./copy";
import { fingerprint } from "./fingerprint";
import { CopyOptions, FingerprintOptions } from "./options";

export * from "./ignore";
export * from "./options";

/**
 * File system utilities.
 */
export class FileSystem {
  /**
   * Copies an entire directory structure.
   * @param srcDir Source directory
   * @param destDir Destination directory
   * @param options options
   * @param rootDir Root directory to calculate exclusions from
   */
  public static copyDirectory(
    srcDir: string,
    destDir: string,
    options: CopyOptions = {},
    rootDir?: string,
  ) {
    return copyDirectory(srcDir, destDir, options, rootDir);
  }

  /**
   * Produces fingerprint based on the contents of a single file or an entire directory tree.
   *
   * Equals cdktn's canonical asset hash (`canonicalAssetHashes`) of the
   * directory as `copyDirectory` stages it: symlinks are followed per
   * `options.follow`, excludes are applied, and every entry is framed with
   * its sorted relative path and mode.
   *
   * The fingerprint will also include an extra string if defined in
   * `options.extraHash`.
   *
   * @param fileOrDirectory The directory or file to fingerprint
   * @param options Fingerprinting options
   */
  public static fingerprint(
    fileOrDirectory: string,
    options: FingerprintOptions = {},
  ) {
    return fingerprint(fileOrDirectory, options);
  }

  /**
   * Checks whether a directory is empty
   *
   * @param dir The directory to check
   */
  public static isEmpty(dir: string): boolean {
    return fs.readdirSync(dir).length === 0;
  }

  /**
   * The real path of the system temp directory
   */
  public static get tmpdir(): string {
    if (FileSystem._tmpdir) {
      return FileSystem._tmpdir;
    }
    FileSystem._tmpdir = fs.realpathSync(os.tmpdir());
    return FileSystem._tmpdir;
  }

  /**
   * Creates a unique temporary directory in the **system temp directory**.
   *
   * @param prefix A prefix for the directory name. Six random characters
   * will be generated and appended behind this prefix.
   */
  public static mkdtemp(prefix: string): string {
    return fs.mkdtempSync(path.join(FileSystem.tmpdir, prefix));
  }

  private static _tmpdir?: string;
}
