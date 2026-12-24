#!/usr/bin/env node
import * as path from "path";
import { readAssembly, readLookupData } from "./assembly";
import { run } from "./cli";
import { Library } from "./library";

// Compiled to `lib/api-cli/main.js`.
const packageRoot = path.resolve(__dirname, "..", "..");

// A reader such as `head` closes the pipe before all output is written.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") {
    throw error;
  }
});

const { code, output } = run(
  process.argv.slice(2),
  () => new Library(readAssembly(packageRoot), readLookupData(packageRoot)),
);
// `process.exit` would drop output that a pipe has not taken yet.
process.exitCode = code;
process.stdout.write(output);
