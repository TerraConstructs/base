import * as path from "path";
import { Assembly, isInterfaceType, Type } from "@jsii/spec";
import { serviceOf } from "./llms-txt";
import { readServiceAliases, reExportsOf } from "./service-aliases";
import { CORE, NAMESPACE_NOTES, UPSTREAM_MODULE_SERVICE } from "./service-map";
import type { JsiiType, LookupData } from "../../src/api-cli/assembly";

export interface LookupDataOptions {
  /** Package root, to read the aliases from the source files. */
  readonly root: string;
  readonly assembly: Assembly;
  /** Assemblies of the dependencies, needed to resolve external structs. */
  readonly dependencies: readonly Assembly[];
  /** Returns the contents of a source file, given its package-relative path. */
  readonly readSource: (file: string) => string;
}

/** Collects what `terraconstructs-api` shows but the assembly does not hold. */
export function buildLookupData(options: LookupDataOptions): LookupData {
  const types = Object.values(options.assembly.types ?? {});
  const files = new Set(
    types.flatMap((type) => type.locationInModule?.filename ?? []),
  );
  const filesByService = new Map<string, string[]>();
  for (const file of [...files].sort()) {
    const service = serviceOf(file, options.readSource(file));
    if (service && service !== CORE) {
      filesByService.set(service, [
        ...(filesByService.get(service) ?? []),
        file,
      ]);
    }
  }
  return {
    services: [...filesByService].map(([label, serviceFiles]) => ({
      label,
      modules: Object.entries(UPSTREAM_MODULE_SERVICE)
        .filter(([, service]) => service === label)
        .map(([module]) => module.replace(/^aws-/, "")),
      files: serviceFiles,
    })),
    aliases: readServiceAliases(options.root).map(
      ({ typeFiles, ...alias }) => ({
        ...alias,
        typeFiles: withReExports(typeFiles).map((file) =>
          path.relative(options.root, file).split(path.sep).join("/"),
        ),
      }),
    ),
    namespaceNotes: NAMESPACE_NOTES,
    externalTypes: externalStructs(types, options.dependencies),
  };
}

/** The files and everything they re-export, transitively. */
function withReExports(files: readonly string[]): string[] {
  const seen = new Set(files);
  for (const file of seen) {
    reExportsOf(file).forEach((target) => seen.add(target.file));
  }
  return [...seen].sort();
}

/** Structs of dependencies that the types inherit from, transitively. */
function externalStructs(
  types: readonly Type[],
  dependencies: readonly Assembly[],
): Record<string, JsiiType> {
  const result: Record<string, JsiiType> = {};
  const visit = (type: Type) => {
    if (!isInterfaceType(type) || !type.datatype) {
      return;
    }
    for (const fqn of type.interfaces ?? []) {
      const external = dependencies
        .map((assembly) => assembly.types?.[fqn])
        .find((candidate) => candidate !== undefined);
      if (external && isInterfaceType(external) && !result[fqn]) {
        result[fqn] = {
          fqn,
          name: external.name,
          namespace: external.namespace,
          kind: external.kind,
          datatype: external.datatype,
          interfaces: external.interfaces,
          docs: external.docs,
          properties: external.properties?.map((property) => ({
            name: property.name,
            type: property.type,
            optional: property.optional,
            docs: property.docs,
          })),
        } as JsiiType;
        visit(external);
      }
    }
  };
  types.forEach(visit);
  return result;
}
