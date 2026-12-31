import * as path from "path";
import { Assembly, ClassType, isClassType, Type } from "@jsii/spec";
import type { ServiceAlias } from "./service-aliases";
import {
  CORE,
  ENTRY_POINTS,
  NAMESPACE_NOTES,
  PATH_SERVICE,
  UPSTREAM_MODULE_SERVICE,
} from "./service-map";

/** File name of the index, relative to the package root. */
export const LLMS_TXT = "llms.txt";

/** Name of the `bin` entry in package.json. */
export const API_COMMAND = "terraconstructs-api";

/** Guide for readers who know AWS CDK, relative to the package root. */
export const DIFFERENCES_DOC = "docs/aws-cdk-differences.md";

const CONSTRUCT_FQN = "constructs.Construct";
const MAX_SUMMARY_LENGTH = 110;

/** Static data that steers the generator, replaceable in tests. */
export interface LlmsTxtData {
  readonly upstreamModuleService: Readonly<Record<string, string>>;
  readonly pathService: ReadonlyArray<readonly [string, string]>;
  readonly namespaceNotes: Readonly<Record<string, string>>;
  readonly entryPoints: readonly string[];
}

export const DEFAULT_DATA: LlmsTxtData = {
  upstreamModuleService: UPSTREAM_MODULE_SERVICE,
  pathService: PATH_SERVICE,
  namespaceNotes: NAMESPACE_NOTES,
  entryPoints: ENTRY_POINTS,
};

export interface LlmsTxtOptions {
  readonly assembly: Assembly;
  /** Assemblies of the dependencies, needed to resolve external base classes. */
  readonly dependencies: readonly Assembly[];
  /** Example program embedded verbatim. */
  readonly skeleton: string;
  /** Returns the contents of a source file, given its package-relative path. */
  readonly readSource: (file: string) => string;
  readonly aliases: readonly ServiceAlias[];
  readonly data?: LlmsTxtData;
}

export interface LlmsTxtResult {
  readonly content: string;
  /** Number of instantiable constructs listed. */
  readonly constructCount: number;
  /** Import paths of the classes without a service. */
  readonly unassigned: readonly string[];
  /** Import paths of the aliases that the service map does not show. */
  readonly unmappedAliases: readonly string[];
  /** Declaration files the index refers to, relative to the package root. */
  readonly typings: readonly string[];
}

interface Entry {
  readonly type: ClassType;
  /** Path below the package import, for example `aws.compute.Vpc`. */
  readonly importPath: string;
  readonly namespace: string;
  readonly service: string;
  readonly isConstruct: boolean;
  readonly typings: string;
}

/**
 * Returns the service label of a source file, or undefined when neither the
 * path table nor an upstream AWS CDK link decides it.
 */
export function serviceOf(
  file: string,
  source: string,
  data: LlmsTxtData = DEFAULT_DATA,
): string | undefined {
  // Files outside of a service directory hold library-wide types.
  if (!/^src\/aws\/[^/]+\//.test(file)) {
    return CORE;
  }
  const byPath = data.pathService.find(([prefix]) => file.startsWith(prefix));
  if (byPath) {
    return byPath[1];
  }
  const link = /aws-cdk\/\S*?\/(aws-[a-z0-9-]+?)(?:-alpha)?\/(?:lib|test)\//;
  const upstream = link.exec(source)?.[1];
  return upstream ? data.upstreamModuleService[upstream] : undefined;
}

/** Renders the index. Reports classes without a service, never throws on them. */
export function renderLlmsTxt(options: LlmsTxtOptions): LlmsTxtResult {
  const { assembly, skeleton, aliases } = options;
  const data = options.data ?? DEFAULT_DATA;
  const types = new Map<string, Type>();
  for (const asm of [...options.dependencies, assembly]) {
    for (const [fqn, type] of Object.entries(asm.types ?? {})) {
      types.set(fqn, type);
    }
  }
  const importPathOf = (fqn: string) => fqn.slice(assembly.name.length + 1);

  const unassigned: string[] = [];
  const entries: Entry[] = Object.values(assembly.types ?? {})
    .filter(isClassType)
    .map((type) => {
      const file = type.locationInModule?.filename;
      if (!file) {
        throw new Error(`${type.fqn} has no source location in the assembly`);
      }
      const service = serviceOf(file, options.readSource(file), data);
      if (!service) {
        unassigned.push(importPathOf(type.fqn));
      }
      return {
        type,
        importPath: importPathOf(type.fqn),
        namespace: type.namespace ?? "",
        service: service ?? "Unassigned",
        isConstruct: extendsConstruct(type, types),
        typings: file.replace(/^src\//, "lib/").replace(/\.ts$/, ".d.ts"),
      };
    })
    .sort((a, b) => compare(a.importPath, b.importPath));

  const constructs = entries.filter((e) => e.isConstruct && !e.type.abstract);
  const helpers = entries.filter((e) => !constructs.includes(e));
  const namespaces = unique(entries.map((e) => e.namespace)).sort(compare);
  const byImportPath = new Map(entries.map((e) => [e.importPath, e]));

  const lines: string[] = [
    `# ${assembly.name}`,
    "",
    "> AWS CDK-style L2 constructs for Terraform/OpenTofu, built on cdktn (CDK Terrain). Class and prop names mostly follow aws-cdk-lib, but the namespaces differ: find a construct below, then look up its API with the command in the next section.",
    "",
    "## Look up an API",
    "",
    `Run this command instead of reading \`.d.ts\` files. It works offline and prints the constructor, all props including inherited ones, the methods and an example of any class, props interface or enum:`,
    "",
    "```sh",
    `npx ${API_COMMAND} RestApi`,
    `npx ${API_COMMAND} search "api gateway"`,
    "```",
    "",
    "`--prop <name>` after a type prints the full docs of one prop, and `list <namespace|service>` prints what exists.",
    "",
    "## Importing",
    "",
    `There is one entry point and there are no subpath imports: \`import { aws, Duration } from "${assembly.name}"\`, then \`aws.<namespace>.<Class>\`. \`App\`, \`TerraformOutput\` and the state backends come from \`cdktn\`.`,
    "",
    "```ts",
    skeleton.trim(),
    "```",
    "",
    ...(aliases.length > 0
      ? [
          "Most services also have a namespace named after their aws-cdk-lib module: `aws.apigateway.RestApi` and `aws.compute.RestApi` are the same class. The category name (`aws.compute`) is the canonical one: the typings, the docs and the lists below use it. In the service map, `aws.compute` = `aws.apigateway` (RestApi) means that both namespaces hold RestApi, not that they are equal.",
          "",
        ]
      : []),
    "Namespaces:",
    "",
  ];

  for (const ns of namespaces.filter((n) => n !== "")) {
    const own = constructs.filter((e) => e.namespace === ns);
    const services = unique(own.map((e) => e.service)).sort(compare);
    const note = data.namespaceNotes[ns];
    const detail = note ?? services.join(", ");
    lines.push(detail ? `- \`${ns}\`: ${detail}` : `- \`${ns}\``);
  }

  lines.push(
    "",
    "## AWS service to namespace",
    "",
    "A service that is not listed has no L2 constructs here; use the resource classes of `@cdktn/provider-aws` for it.",
    "",
  );
  const mapped = new Set<string>();
  /** Renders namespace and aliases, and records the aliases as shown. */
  const place = (ns: string, own: readonly ServiceAlias[], detail: string) => {
    own.forEach((alias) => mapped.add(alias.importPath));
    const names = [ns, ...own.map((alias) => alias.importPath)];
    return `${names.map((n) => `\`${n}\``).join(" = ")} (${detail})`;
  };
  const aliasesOf = (e: Entry) =>
    aliases.filter(
      (alias) =>
        alias.namespaces.includes(e.namespace) ||
        alias.members.includes(e.importPath),
    );

  const places: Array<{ service: string; text: string }> = [];
  const services = unique(entries.map((e) => e.service));
  for (const service of services.filter((s) => s !== CORE)) {
    const own = entries.filter((e) => e.service === service);
    for (const ns of unique(own.map((e) => e.namespace))) {
      const inNamespace = own.filter((e) => e.namespace === ns);
      const listed = inNamespace.filter((e) => constructs.includes(e));
      const note = data.namespaceNotes[ns];
      if (listed.length > 0) {
        // Constructs of one service can be spread over several aliases.
        const groups = new Map<string, Entry[]>();
        for (const e of listed) {
          const key = aliasesOf(e)
            .map((alias) => alias.importPath)
            .join();
          groups.set(key, [...(groups.get(key) ?? []), e]);
        }
        for (const group of groups.values()) {
          const names = group.map((e) => e.type.name).join(", ");
          places.push({ service, text: place(ns, aliasesOf(group[0]), names) });
        }
      } else if (note) {
        const shown = unique(inNamespace.flatMap(aliasesOf));
        places.push({ service, text: place(ns, shown, note) });
      }
      // A stray helper does not make its namespace a place to look for the service.
    }
  }
  // Namespaces without any class have no entry to derive the service from.
  for (const ns of unique(aliases.flatMap((alias) => alias.namespaces))) {
    const symbolId = assembly.submodules?.[`${assembly.name}.${ns}`]?.symbolId;
    const note = data.namespaceNotes[ns];
    if (symbolId && note && !namespaces.includes(ns)) {
      const file = `${symbolId.split(":")[0]}.ts`;
      const service = serviceOf(file, options.readSource(file), data);
      if (service) {
        const own = aliases.filter((alias) => alias.namespaces.includes(ns));
        places.push({ service, text: place(ns, own, note) });
      }
    }
  }
  for (const service of unique(places.map((p) => p.service)).sort(compare)) {
    const texts = places.filter((p) => p.service === service);
    lines.push(`- ${service}: ${texts.map((p) => p.text).join("; ")}`);
  }

  lines.push(
    "",
    "## Common non-construct classes",
    "",
    ...data.entryPoints.map((importPath) => {
      const entry = byImportPath.get(importPath);
      if (!entry) {
        throw new Error(`Entry point ${importPath} is not in the assembly`);
      }
      return `- \`${importPath}\`${summaryOf(entry.type)} [${entry.typings}]`;
    }),
    "",
    "## Constructs",
    "",
    "Format: `import path` (props interface): summary [typings file, relative to the directory in the heading]. The props interface is in the same namespace unless it is written with a path. Do not use entries marked (deprecated) in new code.",
  );
  for (const ns of namespaces) {
    const own = constructs.filter((e) => e.namespace === ns);
    const others = helpers.filter((e) => e.namespace === ns);
    const dir = typingsDirectory(assembly, ns);
    lines.push("", `### ${ns || "Package root"} [${dir}/]`);
    for (const service of unique(own.map((e) => e.service)).sort(compare)) {
      lines.push("", `#### ${service}`, "");
      for (const e of own.filter((c) => c.service === service)) {
        const props = propsOf(e.type, types);
        const propsPath = props && importPathOf(props);
        const sameNamespace =
          props && (types.get(props)?.namespace ?? "") === ns;
        const label = sameNamespace ? types.get(props)!.name : propsPath;
        lines.push(
          `- \`${e.importPath}\`${label ? ` (${label})` : ""}${deprecationOf(e.type)}${summaryOf(e.type)} [${path.posix.relative(dir, e.typings)}]`,
        );
      }
    }
    if (others.length > 0) {
      lines.push(
        "",
        `Other classes (helpers and abstract bases): ${others.map((e) => `${e.type.name}${deprecationOf(e.type)}`).join(", ")}`,
      );
    }
  }

  lines.push(
    "",
    "## More",
    "",
    `- [Differences from AWS CDK](${DIFFERENCES_DOC}): read this first when porting aws-cdk-lib code.`,
    `- Any type that is not listed: \`npx ${API_COMMAND} <Name>\`. The typings file of a construct is only needed for what the command does not print.`,
    "",
  );

  return {
    content: lines.join("\n"),
    constructCount: constructs.length,
    unassigned,
    unmappedAliases: aliases
      .map((alias) => alias.importPath)
      .filter((importPath) => !mapped.has(importPath)),
    typings: unique(entries.map((e) => e.typings)),
  };
}

function extendsConstruct(type: ClassType, types: Map<string, Type>): boolean {
  let fqn: string | undefined = type.fqn;
  while (fqn) {
    if (fqn === CONSTRUCT_FQN) {
      return true;
    }
    const current = types.get(fqn);
    if (!current) {
      throw new Error(`${type.fqn}: base class ${fqn} is in no assembly`);
    }
    fqn = isClassType(current) ? current.base : undefined;
  }
  return false;
}

/** Fqn of the third constructor parameter, following inherited constructors. */
function propsOf(
  type: ClassType,
  types: Map<string, Type>,
): string | undefined {
  let current: Type | undefined = type;
  while (current && isClassType(current)) {
    if (current.initializer) {
      const ref = current.initializer.parameters?.[2]?.type;
      return ref && "fqn" in ref ? ref.fqn : undefined;
    }
    current = current.base ? types.get(current.base) : undefined;
  }
  return undefined;
}

function typingsDirectory(assembly: Assembly, namespace: string): string {
  if (namespace === "") {
    return "lib";
  }
  const symbolId =
    assembly.submodules?.[`${assembly.name}.${namespace}`]?.symbolId;
  if (!symbolId) {
    throw new Error(`Namespace ${namespace} has no source location`);
  }
  return path.posix.dirname(symbolId.split(":")[0]).replace(/^src/, "lib");
}

function deprecationOf(type: Type): string {
  return type.docs?.deprecated === undefined ? "" : " (deprecated)";
}

function summaryOf(type: Type): string {
  const summary = type.docs?.summary?.replace(/\s+/g, " ").trim();
  if (!summary) {
    return "";
  }
  if (summary.length <= MAX_SUMMARY_LENGTH) {
    return `: ${summary}`;
  }
  const cut = summary.slice(0, MAX_SUMMARY_LENGTH);
  return `: ${cut.slice(0, cut.lastIndexOf(" "))}...`;
}

function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)];
}

/** Locale-independent order, so that every machine writes the same file. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
