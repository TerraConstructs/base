import type { JsiiType } from "./assembly";
import { describeType, FieldDoc, MethodDoc, TypeDoc } from "./describe";
import { compare, Library, normalize } from "./library";
import { renderMember, renderType, shorten } from "./render";

export const EXIT_OK = 0;
export const EXIT_NOT_FOUND = 1;
export const EXIT_USAGE = 2;

const COMMAND = "terraconstructs-api";
const MAX_SEARCH_LINES = 25;
const MAX_SUMMARY = 100;

export const HELP = `${COMMAND}: look up the API of the installed terraconstructs version

Usage:
  ${COMMAND} <Name>                 constructor, all props, methods and example
  ${COMMAND} <Name> --prop <prop>   full docs of one prop and of its type
  ${COMMAND} search <text>          search type names, AWS services, summaries
  ${COMMAND} list [namespace|service]

<Name> is a class, props interface or enum, with or without its namespace:
  RestApi, aws.compute.RestApi, aws.apigateway.RestApi, RestApiProps

Options:
  --json   print JSON instead of text
  --help   print this text

Exit codes: 0 found, 1 not found or ambiguous, 2 wrong usage
`;

export interface Result {
  readonly code: number;
  readonly output: string;
}

interface Arguments {
  readonly positional: readonly string[];
  readonly json: boolean;
  readonly help: boolean;
  readonly prop?: string;
}

/** Runs one command. `load` is not called for help and usage errors. */
export function run(argv: readonly string[], load: () => Library): Result {
  let args: Arguments;
  try {
    args = parse(argv);
  } catch (error) {
    return usage((error as Error).message, argv.includes("--json"));
  }
  if (args.help) {
    return { code: EXIT_OK, output: HELP };
  }
  const [command, ...rest] = args.positional;
  if (command === undefined) {
    return usage("Missing <Name>", args.json);
  }
  if (command === "search" || command === "list") {
    if (args.prop !== undefined) {
      return usage(`--prop does not apply to ${command}`, args.json);
    }
    const text = rest.join(" ");
    if (command === "list") {
      return list(load(), text, args.json);
    }
    return normalize(text) === ""
      ? usage("Missing <text>", args.json)
      : search(load(), text, args.json);
  }
  if (rest.length > 0) {
    return usage(
      `Unexpected "${rest[0]}". To search: ${COMMAND} search ${args.positional.join(" ")}`,
      args.json,
    );
  }
  return lookup(load(), command, args);
}

function parse(argv: readonly string[]): Arguments {
  const positional: string[] = [];
  let json = false;
  let help = false;
  let prop: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--prop" || arg.startsWith("--prop=")) {
      prop = arg === "--prop" ? argv[++i] : arg.slice("--prop=".length);
      if (!prop || prop.startsWith("-")) {
        throw new Error("--prop needs the name of a prop");
      }
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option ${arg}`);
    } else {
      positional.push(arg);
    }
  }
  return { positional, json, help, prop };
}

function lookup(library: Library, query: string, args: Arguments): Result {
  const resolution = library.resolve(query);
  if (resolution.kind === "ambiguous") {
    const { candidates } = resolution;
    return result(EXIT_NOT_FOUND, args.json, {
      json: {
        error: "ambiguous",
        query,
        candidates: briefs(library, candidates),
      },
      text: [
        `"${query}" is ambiguous. Use one of:`,
        ...candidates.map((type) => summaryLine(library, type)),
      ],
    });
  }
  if (resolution.kind === "missing") {
    // A namespace is a natural first guess when the class name is unknown.
    if (args.prop === undefined && library.typesInNamespace(query)) {
      return list(library, query, args.json);
    }
    const { suggestions, namespace } = resolution;
    const hint =
      namespace === undefined
        ? ""
        : ` in ${namespace} (terraconstructs names may differ from aws-cdk-lib)`;
    return result(EXIT_NOT_FOUND, args.json, {
      json: {
        error: "not found",
        query,
        namespace,
        suggestions: briefs(library, suggestions, namespace),
      },
      text: [
        `"${query}" not found${hint}.${suggestions.length > 0 ? " Did you mean:" : ""}`,
        ...suggestions.map((type) => summaryLine(library, type, namespace)),
        `Or search by service or topic: ${COMMAND} search <text>`,
      ],
    });
  }

  const doc = describeType(library, resolution.type);
  const also = resolution.near.map((type) => ({
    importPath: library.aliasesOf(type)[0] ?? library.importPath(type.fqn),
    service: library.serviceOf(type),
  }));
  const alsoNote =
    also.length > 0
      ? `Also: ${also.map((a) => `${a.importPath} (${a.service})`).join(", ")}\n`
      : "";
  if (args.prop === undefined) {
    const others = resolution.others.map((t) => library.importPath(t.fqn));
    const note =
      others.length > 0
        ? `Other types of this name: ${others.join(", ")}\n`
        : "";
    return {
      code: EXIT_OK,
      output: args.json
        ? toJson({
            ...doc,
            props: doc.props.map(withTypeOutline),
            staticProperties: doc.staticProperties.map(withTypeOutline),
            properties: doc.properties.map(withTypeOutline),
            others,
            also,
          })
        : alsoNote + note + renderType(doc, library.name),
    };
  }
  const member = findMember(doc, args.prop);
  if (!member) {
    const known = (doc.props.length > 0 ? doc.props : membersOf(doc)).map(
      (m) => m.name,
    );
    return result(EXIT_NOT_FOUND, args.json, {
      json: {
        error: "prop not found",
        query,
        prop: args.prop,
        props: known,
        also,
      },
      text: [
        `${alsoNote}${doc.importPath} has no prop "${args.prop}". It has: ${known.join(", ")}`,
      ],
    });
  }
  return {
    code: EXIT_OK,
    output: args.json
      ? toJson({ owner: doc.fqn, ...member, also })
      : alsoNote + renderMember(member, doc),
  };
}

/** Keeps the shape of the mentioned types; `--prop` has their docs. */
function withTypeOutline(field: FieldDoc) {
  return {
    ...field,
    types: field.types.map((type) => ({
      importPath: type.importPath,
      kind: type.kind,
      members: type.members?.map(({ name }) => name),
      fields: type.fields?.map(
        (f) => `${f.name}${f.optional ? "?" : ""}: ${f.type}`,
      ),
    })),
  };
}

/** Props come first: they win over an attribute of the same name. */
function membersOf(doc: TypeDoc): Array<FieldDoc | MethodDoc> {
  return [
    ...doc.props,
    ...doc.staticMethods,
    ...doc.staticProperties,
    ...doc.methods,
    ...doc.properties,
  ];
}

function findMember(
  doc: TypeDoc,
  name: string,
): FieldDoc | MethodDoc | undefined {
  const members = membersOf(doc);
  return (
    members.find((m) => m.name === name) ??
    members.find((m) => m.name.toLowerCase() === name.toLowerCase())
  );
}

function search(library: Library, text: string, json: boolean): Result {
  const wanted = normalize(text);
  const words = text.split(/\s+/).map(normalize).filter(Boolean);
  const services = library.matchServices(text);
  const matches = library
    .rank(library.types)
    .flatMap((type, order) => {
      const name = normalize(type.name);
      const summary = normalize(type.docs?.summary ?? "");
      const service = library.serviceOf(type);
      const everything = `${name} ${normalize(service ?? "")} ${summary}`;
      const score =
        name === wanted
          ? 0
          : service && services.includes(service)
            ? // Props and enums are one lookup away from their construct.
              type.kind === "class"
              ? 1
              : 3
            : name.includes(wanted)
              ? 2
              : words.every((word) => name.includes(word))
                ? 4
                : words.every((word) => everything.includes(word))
                  ? 5
                  : undefined;
      return score === undefined ? [] : [{ type, score, order }];
    })
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .map(({ type }) => type);

  if (matches.length === 0) {
    return result(EXIT_NOT_FOUND, json, {
      json: {
        error: "not found",
        query: text,
        services: serviceLabels(library),
      },
      text: [
        `Nothing matches "${text}". AWS services with constructs: ${serviceLabels(library).join(", ")}`,
      ],
    });
  }
  const cut = matches.length > MAX_SEARCH_LINES;
  const shown = matches.slice(0, cut ? MAX_SEARCH_LINES - 1 : undefined);
  return result(EXIT_OK, json, {
    json: {
      query: text,
      total: matches.length,
      results: briefs(library, shown),
    },
    text: [
      ...shown.map((type) => summaryLine(library, type)),
      ...(cut
        ? [
            `(${matches.length - shown.length} more; narrow the text, or: ${COMMAND} list ${library.matchServices(text).length > 0 ? text : "<namespace>"})`,
          ]
        : []),
    ],
  });
}

function list(library: Library, query: string, json: boolean): Result {
  if (query === "") {
    return listNamespaces(library, json);
  }
  const namespace = library.typesInNamespace(query);
  const services = namespace ? [] : library.matchServices(query);
  const types =
    namespace?.types ??
    library.types.filter((type) =>
      services.includes(library.serviceOf(type) ?? ""),
    );
  if (types.length === 0 && !namespace) {
    return result(EXIT_NOT_FOUND, json, {
      json: {
        error: "not found",
        query,
        namespaces: library.namespaces(),
        services: serviceLabels(library),
      },
      text: [
        `No namespace or service "${query}".`,
        `Namespaces: ${library.namespaces().join(", ")}`,
        `Services: ${serviceLabels(library).join(", ")}`,
      ],
    });
  }

  const ranked = library.rank(types);
  const isListed = (type: JsiiType) =>
    type.kind === "class" && !type.abstract && library.isConstruct(type);
  const constructs = ranked.filter(isListed);
  const classes = ranked.filter((t) => t.kind === "class" && !isListed(t));
  const enums = ranked.filter((type) => type.kind === "enum");
  const structs = ranked.filter((type) => library.isStruct(type));
  const title = namespace?.importPath ?? services.join(", ");
  // Types can come from several namespaces, which the names then have to show.
  const mixed = new Set(types.map((type) => type.namespace ?? "")).size > 1;
  const group = (label: string, members: readonly JsiiType[]) =>
    members.length > 0
      ? [
          "",
          `${label}: ${members.map((t) => (mixed ? library.importPath(t.fqn) : t.name)).join(", ")}`,
        ]
      : [];
  return result(EXIT_OK, json, {
    json: { query: title, types: briefs(library, ranked) },
    text: [
      `# ${title}`,
      ...constructs.map((type) => summaryLine(library, type)),
      ...group("Other classes", classes),
      ...group("Enums", enums),
      ...(structs.length > 0
        ? ["", `Plus ${structs.length} props interfaces; look one up by name.`]
        : []),
    ],
  });
}

function listNamespaces(library: Library, json: boolean): Result {
  const entries = library.namespaces().map((importPath) => {
    const types = library.types.filter((t) => t.namespace === importPath);
    const services = types.flatMap((type) =>
      type.kind === "class" ? (library.serviceOf(type) ?? []) : [],
    );
    return {
      importPath,
      types: types.length,
      note: library.data.namespaceNotes[importPath],
      services: [...new Set(services)].sort(compare),
    };
  });
  const aliases = library.data.aliases.map((a) => a.importPath).sort(compare);
  return result(EXIT_OK, json, {
    json: { namespaces: entries, aliases, services: serviceLabels(library) },
    text: [
      ...entries.map((e) => {
        const detail =
          e.note ?? (e.services.join(", ") || "library-wide types");
        return `${e.importPath}${detail ? ` - ${detail}` : ""}`;
      }),
      "",
      `Service-named namespaces with the same classes: ${aliases.join(", ")}`,
      `Next: ${COMMAND} list <namespace|service>`,
    ],
  });
}

function serviceLabels(library: Library): string[] {
  return library.data.services.map(({ label }) => label).sort(compare);
}

function summaryLine(
  library: Library,
  type: JsiiType,
  namespace?: string,
): string {
  const summary = summaryOf(type);
  return `${library.importPathIn(namespace, type)}${type.docs?.deprecated === undefined ? "" : " (deprecated)"}${summary ? ` - ${shorten(summary, MAX_SUMMARY)}` : ""}`;
}

function summaryOf(type: JsiiType): string | undefined {
  return type.docs?.summary?.replace(/\s+/g, " ").trim();
}

function briefs(
  library: Library,
  types: readonly JsiiType[],
  namespace?: string,
) {
  return types.map((type) => ({
    fqn: type.fqn,
    importPath: library.importPathIn(namespace, type),
    kind: library.isStruct(type) ? "struct" : type.kind,
    service: library.serviceOf(type),
    deprecated: type.docs?.deprecated === undefined ? undefined : true,
    summary: summaryOf(type),
  }));
}

function usage(message: string, json: boolean): Result {
  return result(EXIT_USAGE, json, {
    json: { error: "usage", message },
    text: [`${message}\n`, HELP.trimEnd()],
  });
}

function result(
  code: number,
  json: boolean,
  content: { json: unknown; text: readonly string[] },
): Result {
  return {
    code,
    output: json ? toJson(content.json) : `${content.text.join("\n")}\n`,
  };
}

function toJson(value: unknown): string {
  return `${JSON.stringify(value)}\n`;
}
