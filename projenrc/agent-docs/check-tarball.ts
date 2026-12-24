import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { DIFFERENCES_DOC, LLMS_TXT } from "./llms-txt";

const REQUIRED: Record<string, string> = {
  [LLMS_TXT]: 'run "pnpm exec projen docs:llms" after compiling',
  [DIFFERENCES_DOC]: "it is a committed file that .npmignore must not exclude",
};

const directory = path.resolve(__dirname, "..", "..", "dist", "js");
const tarballs = fs.readdirSync(directory).filter((f) => f.endsWith(".tgz"));
if (tarballs.length === 0) {
  throw new Error(`No npm tarball in ${directory}`);
}

for (const tarball of tarballs) {
  for (const [file, hint] of Object.entries(REQUIRED)) {
    let content = "";
    try {
      content = execFileSync(
        "tar",
        ["-xOzf", path.join(directory, tarball), `package/${file}`],
        { encoding: "utf-8", stdio: ["ignore", "pipe", "ignore"] },
      );
    } catch {
      // tar exits non-zero when the archive has no such member.
    }
    if (content.trim() === "") {
      throw new Error(`${file} is missing or empty in ${tarball}: ${hint}`);
    }
  }
  console.log(`${tarball}: contains ${Object.keys(REQUIRED).join(", ")}`);
}
