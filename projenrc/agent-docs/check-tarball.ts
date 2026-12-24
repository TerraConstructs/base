import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { API_COMMAND, DIFFERENCES_DOC, LLMS_TXT } from "./llms-txt";
import { LOOKUP_DATA_FILE } from "../../src/api-cli/assembly";

const root = path.resolve(__dirname, "..", "..");
const { bin } = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf-8"),
);
const apiBin: string | undefined = bin?.[API_COMMAND];
if (!apiBin) {
  throw new Error(`package.json has no bin entry ${API_COMMAND}`);
}

const REQUIRED: Record<string, string> = {
  [apiBin]: "jsii must compile it from src/api-cli",
  [LOOKUP_DATA_FILE]: 'run "pnpm exec projen docs:lookup-data" after compiling',
  ".jsii": `${API_COMMAND} reads it`,
  [LLMS_TXT]: 'run "pnpm exec projen docs:llms" after compiling',
  [DIFFERENCES_DOC]: "it is a committed file that .npmignore must not exclude",
};

const directory = path.join(root, "dist", "js");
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
        {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
          maxBuffer: 64 * 1024 * 1024,
        },
      );
    } catch {
      // tar exits non-zero when the archive has no such member.
    }
    if (content.trim() === "") {
      throw new Error(`${file} is missing or empty in ${tarball}: ${hint}`);
    }
    if (file === apiBin && !content.startsWith("#!/usr/bin/env node\n")) {
      throw new Error(
        `${file} in ${tarball} does not start with a node shebang`,
      );
    }
  }
  const listing = execFileSync(
    "tar",
    ["-tvzf", path.join(directory, tarball), `package/${apiBin}`],
    { encoding: "utf-8" },
  );
  if (!/^-rwxr-xr-x/.test(listing)) {
    throw new Error(`${apiBin} in ${tarball} is not executable: ${listing}`);
  }
  console.log(`${tarball}: contains ${Object.keys(REQUIRED).join(", ")}`);
}
