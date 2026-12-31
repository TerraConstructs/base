import * as fs from "fs";
import * as path from "path";
import { Assembly, loadAssemblyFromPath } from "@jsii/spec";

/** The generators only read names and docs, so every jsii feature is fine. */
export function loadAssembly(directory: string): Assembly {
  const { usedFeatures } = JSON.parse(
    fs.readFileSync(path.join(directory, ".jsii"), "utf-8"),
  );
  return loadAssemblyFromPath(directory, false, usedFeatures ?? []);
}
