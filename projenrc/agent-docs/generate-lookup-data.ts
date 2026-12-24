import * as fs from "fs";
import * as path from "path";
import { loadAssembly } from "./load-assembly";
import { buildLookupData } from "./lookup-data";
import { LOOKUP_DATA_FILE } from "../../src/api-cli/assembly";

const root = path.resolve(__dirname, "..", "..");
const assembly = loadAssembly(root);
const data = buildLookupData({
  root,
  assembly,
  dependencies: Object.keys(assembly.dependencies ?? {}).map((name) =>
    loadAssembly(path.join(root, "node_modules", name)),
  ),
  readSource: (file) => fs.readFileSync(path.join(root, file), "utf-8"),
});
const content = JSON.stringify(data);
fs.writeFileSync(path.join(root, LOOKUP_DATA_FILE), content);
console.log(
  `${LOOKUP_DATA_FILE}: ${content.length} chars, ${data.services.length} services, ${Object.keys(data.externalTypes).length} external structs`,
);
