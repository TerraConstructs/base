import * as fs from "fs";
import * as path from "path";
import { Assembly, loadAssemblyFromPath } from "@jsii/spec";
import { LLMS_TXT, renderLlmsTxt } from "./llms-txt";
import { readServiceAliases } from "./service-aliases";

const root = path.resolve(__dirname, "..", "..");

/** The generator only reads names and docs, so every jsii feature is fine. */
function load(directory: string): Assembly {
  const { usedFeatures } = JSON.parse(
    fs.readFileSync(path.join(directory, ".jsii"), "utf-8"),
  );
  return loadAssemblyFromPath(directory, false, usedFeatures ?? []);
}

const assembly = load(root);
const result = renderLlmsTxt({
  assembly,
  dependencies: Object.keys(assembly.dependencies ?? {}).map((name) =>
    load(path.join(root, "node_modules", name)),
  ),
  skeleton: fs.readFileSync(path.join(__dirname, "skeleton.ts"), "utf-8"),
  aliases: readServiceAliases(root),
  readSource: (file) => fs.readFileSync(path.join(root, file), "utf-8"),
});

if (result.unassigned.length > 0) {
  throw new Error(
    `No AWS service for: ${result.unassigned.join(", ")}. Add the source path to projenrc/agent-docs/service-map.ts`,
  );
}
if (result.unmappedAliases.length > 0) {
  throw new Error(
    `Not in the service map: ${result.unmappedAliases.join(", ")}. Add a note for the category namespace to projenrc/agent-docs/service-map.ts`,
  );
}
const missing = result.typings.filter(
  (file) => !fs.existsSync(path.join(root, file)),
);
if (missing.length > 0) {
  throw new Error(`Typings files do not exist: ${missing.join(", ")}`);
}

fs.writeFileSync(path.join(root, LLMS_TXT), result.content);
console.log(
  `${LLMS_TXT}: ${result.content.length} chars, ${result.constructCount} constructs`,
);
