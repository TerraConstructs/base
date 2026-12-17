// https://github.com/aws/aws-cdk/blob/v2.186.0/packages/aws-cdk-lib/core/lib/fs/copy.ts

import * as fs from "fs";
import * as path from "path";
import { CopyOptions } from "./options";
import { stagedEntries } from "./staged-tree";

export function copyDirectory(
  srcDir: string,
  destDir: string,
  options: CopyOptions = {},
  rootDir?: string,
) {
  if (!fs.statSync(srcDir).isDirectory()) {
    throw new Error(`${srcDir} is not a directory`);
  }

  // ensure the destination directory exists
  fs.mkdirSync(destDir, { recursive: true });

  for (const entry of stagedEntries(srcDir, options, rootDir)) {
    const destPath = path.join(destDir, entry.relPath);
    switch (entry.kind) {
      case "dir":
        fs.mkdirSync(destPath);
        break;
      case "file":
        fs.copyFileSync(entry.source, destPath);
        break;
      case "link":
        fs.symlinkSync(entry.target, destPath);
        break;
    }
  }
}
