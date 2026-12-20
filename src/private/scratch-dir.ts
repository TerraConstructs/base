import * as fs from "fs";
import { FileSystem } from "../fs";

const scratchDirs = new Set<string>();

function sweep() {
  for (const dir of scratchDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort on the way out
    }
  }
  scratchDirs.clear();
}

/**
 * Create a temp directory that is removed when the process exits.
 *
 * For an asset source prepared at construction: cdktn stages it at synth,
 * possibly more than once (re-synth into another outdir), so it cannot be
 * removed any earlier. cdktn core sweeps its own eager-build scratch the
 * same way.
 */
export function scratchDir(prefix: string): string {
  const dir = FileSystem.mkdtemp(prefix);
  if (scratchDirs.size === 0) {
    process.once("exit", sweep);
  }
  scratchDirs.add(dir);
  return dir;
}
