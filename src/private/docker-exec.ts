// https://github.com/aws/aws-cdk/blob/v2.186.0/packages/aws-cdk-lib/core/lib/private/asset-staging.ts

import { spawnSync, SpawnSyncOptions } from "child_process";
import { ExecutionError } from "../errors";

export function dockerExec(args: string[], options?: SpawnSyncOptions) {
  const prog = process.env.CDK_DOCKER ?? "docker";
  const proc = spawnSync(
    prog,
    args,
    options ?? {
      encoding: "utf-8",
      stdio: [
        // show Docker output
        "ignore", // ignore stdio
        // AWSCDK: process.stderr, // redirect stdout to stderr (causes radix error in bun?)
        "inherit",
        "inherit", // inherit stderr
      ],
    },
  );

  if (proc.error) {
    throw proc.error;
  }

  if (proc.status !== 0) {
    const reason =
      proc.signal != null ? `signal ${proc.signal}` : `status ${proc.status}`;
    const command = [
      prog,
      ...args.map((arg) =>
        /[^a-z0-9_-]/i.test(arg) ? JSON.stringify(arg) : arg,
      ),
    ].join(" ");

    function prependLines(
      firstLine: string,
      text: Buffer | string | undefined,
    ): string[] {
      if (!text || text.length === 0) {
        return [];
      }
      const padding = " ".repeat(firstLine.length);
      return text
        .toString("utf-8")
        .split("\n")
        .map((line, idx) => `${idx === 0 ? firstLine : padding}${line}`);
    }

    throw new ExecutionError(
      [
        `${prog} exited with ${reason}`,
        ...(prependLines("--> STDOUT:  ", proc.stdout) ?? []),
        ...(prependLines("--> STDERR:  ", proc.stderr) ?? []),
        `--> Command: ${command}`,
      ].join("\n"),
    );
  }

  return proc;
}
