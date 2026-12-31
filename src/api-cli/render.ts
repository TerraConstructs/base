import type {
  Docs,
  FieldDoc,
  MethodDoc,
  ReferencedType,
  TypeDoc,
} from "./describe";

/** Target size of a type page in characters. */
export const PAGE_BUDGET = 4000;

/** Most fields or members of a type that a prop line shows inline. */
const MAX_INLINE_NAMES = 8;

/** Boilerplate in the docs of generated structs. */
const REGISTRY_LINK = /Docs at Terraform Registry: \{@link [^}]*\}/g;

/** Prose defaults are cut to the limit, below this limit they are left out. */
const MIN_CUT_DEFAULT = 50;

/** How much of a type page to print. A length of 0 leaves the text out. */
interface Detail {
  readonly propDocs: number;
  readonly defaults: number;
  /** Doc lines on methods. */
  readonly methodDocs: number;
  /** Doc lines on enum members and static properties. */
  readonly memberDocs: number;
  /** Longest inline rendering of the type of a prop. */
  readonly inline: number;
  /** Whether inherited methods have a signature, or only a name. */
  readonly inheritedSignatures: boolean;
  /** Whether signatures, attributes and common props show their types. */
  readonly types: boolean;
}

function detail(
  propDocs: number,
  defaults: number,
  methodDocs: number,
  memberDocs: number,
  inline: number,
  inheritedSignatures = false,
  types = false,
): Detail {
  return {
    propDocs,
    defaults,
    methodDocs,
    memberDocs,
    inline,
    inheritedSignatures,
    types,
  };
}

/** From the most to the least detailed; every level names every prop. */
const DETAILS: readonly Detail[] = [
  detail(160, 100, 100, 100, 250, true, true),
  detail(120, 80, 80, 80, 250, false, true),
  detail(100, 60, 60, 60, 200, false, true),
  detail(100, 60, 60, 60, 200),
  detail(80, 50, 0, 60, 200),
  detail(65, 50, 0, 0, 160),
  detail(50, 40, 0, 0, 100),
  detail(0, 50, 0, 0, 160),
  detail(0, 30, 0, 0, 100),
  detail(0, 30, 0, 0, 0),
  detail(0, 0, 0, 0, 0),
];

/** Renders a type with the most detail that fits the budget. */
export function renderType(
  doc: TypeDoc,
  packageName: string,
  budget = PAGE_BUDGET,
): string {
  let page = "";
  for (const level of DETAILS) {
    page = renderPage(doc, packageName, level);
    if (page.length <= budget) {
      break;
    }
  }
  return page;
}

function renderPage(doc: TypeDoc, packageName: string, level: Detail): string {
  const inlined = new Set<string>();
  const kind = [
    doc.abstract && doc.kind === "class" ? "abstract" : "",
    doc.construct ? "construct" : doc.kind,
  ]
    .filter(Boolean)
    .join(" ");
  const root = doc.importPath.split(".")[0];
  const lines = [
    `# ${doc.fqn} (${kind})`,
    ...(doc.deprecated === undefined ? [] : [deprecation(doc)]),
    ...(doc.summary ? [doc.summary] : []),
    `Import: \`import { ${root} } from "${packageName}"\`, then \`${doc.importPath}\`${doc.aliases.length > 0 ? ` (same as ${doc.aliases.map((a) => `\`${a}\``).join(", ")})` : ""}`,
  ];
  if (doc.kind === "class") {
    lines.push(
      doc.constructorParameters && !doc.abstract
        ? `Constructor: \`new ${doc.importPath}(${parameters(doc.constructorParameters)})\``
        : `Constructor: none, ${doc.abstract ? "the class is abstract; use a static factory or a subclass" : "use a static member"}`,
    );
  }

  const section = (title: string, content: readonly string[]) => {
    if (content.length > 0) {
      lines.push("", `## ${title}`, ...content);
    }
  };
  const propsTitle =
    doc.kind === "struct" ? "Fields" : `Props: ${doc.propsType}`;
  section(
    `${propsTitle} (? = optional, [default])`,
    doc.props
      .filter((prop) => !prop.common)
      .map((prop) => propLine(prop, level, inlined)),
  );
  const common = doc.props.filter((prop) => prop.common);
  if (common.length > 0) {
    lines.push(
      `- Common to all constructs (all optional): ${declarations(common, level.types)}`,
    );
  }
  if (doc.unknownBases.length > 0) {
    lines.push(`Also has the fields of ${doc.unknownBases.join(", ")}.`);
  }
  section("Members", memberLines(doc.enumMembers, level.memberDocs));
  section(
    "Static factories and methods",
    doc.staticMethods
      .filter((m) => !m.common)
      .map((m) => methodLine(m, level, doc.importPath)),
  );
  section(
    "Static properties",
    memberLines(doc.staticProperties, level.memberDocs),
  );

  const own = doc.methods.filter((m) => !m.inheritedFrom);
  const inherited = doc.methods.filter((m) => m.inheritedFrom && !m.common);
  const full = level.inheritedSignatures ? [...own, ...inherited] : own;
  section(
    "Methods",
    full.map((m) => methodLine(m, level)),
  );
  if (!level.inheritedSignatures && inherited.length > 0) {
    section("Inherited methods", [names(inherited)]);
  }
  const properties = doc.properties.filter((p) => !p.common);
  section(
    "Properties",
    properties.length > 0 ? [declarations(properties, level.types)] : [],
  );
  if (doc.example) {
    section("Example", ["```ts", doc.example.trim(), "```"]);
  }
  if (doc.props.length > 0) {
    lines.push("", `Full text of one prop: add \`--prop <name>\`.`);
  } else if (doc.methods.length + doc.staticMethods.length > 0) {
    lines.push("", `Full text of one member: add \`--prop <name>\`.`);
  }
  return `${lines.join("\n")}\n`;
}

/** Renders one prop, property or method without shortening any text. */
export function renderMember(
  member: FieldDoc | MethodDoc,
  owner: TypeDoc,
): string {
  const isMethod = "parameters" in member;
  const lines = [
    `# ${owner.importPath} ${member.name}`,
    isMethod
      ? `\`${signature(member)}\``
      : `\`${member.name}${member.optional ? "?" : ""}: ${member.type}\` (${member.optional ? "optional" : "required"})`,
  ];
  if (member.inheritedFrom) {
    lines.push(`Declared by ${member.inheritedFrom}`);
  }
  if (member.deprecated !== undefined) {
    lines.push(deprecation(member));
  }
  if (member.default) {
    lines.push(`Default: ${member.default}`);
  }
  lines.push(
    ...[member.summary, member.remarks].flatMap((t) => (t ? ["", t] : [])),
  );
  if (isMethod) {
    const documented = member.parameters.filter((p) => p.summary);
    if (documented.length > 0) {
      lines.push("", ...documented.map((p) => `- ${p.name}: ${p.summary}`));
    }
    return `${lines.join("\n")}\n`;
  }
  for (const type of member.types) {
    lines.push("", `## ${type.importPath} (${type.kind})`);
    if (type.deprecated !== undefined) {
      lines.push(deprecation(type));
    }
    if (type.summary) {
      lines.push(type.summary);
    }
    lines.push(
      ...(type.fields ?? []).map(
        (f) =>
          `- ${f.name}${f.optional ? "?" : ""}: ${f.type}${trailer(f, Infinity, Infinity)}`,
      ),
      ...memberLines(type.members ?? [], Infinity).map((line) =>
        type.kind === "class"
          ? line.replace(/^- /, `- ${lastName(type)}.`)
          : line,
      ),
    );
  }
  return `${lines.join("\n")}\n`;
}

/** Shortens a text at a word boundary. */
export function shorten(text: string, length: number): string {
  if (text.length <= length) {
    return text;
  }
  const cut = text.slice(0, length);
  const space = cut.lastIndexOf(" ");
  return `${space > 0 ? cut.slice(0, space) : cut}...`;
}

function propLine(prop: FieldDoc, level: Detail, inlined: Set<string>): string {
  const shown = prop.types.flatMap((type) =>
    inlineType(type, level.inline, inlined),
  );
  return `- ${prop.name}${prop.optional ? "?" : ""}: ${prop.type}${shown.join("")}${trailer(prop, level.propDocs, level.defaults)}`;
}

function declarations(fields: readonly FieldDoc[], types: boolean): string {
  if (!types) {
    return names(fields);
  }
  return fields
    .map(
      (f) =>
        `${f.name}${f.optional ? "?" : ""}: ${f.type}${f.deprecated === undefined ? "" : " (deprecated)"}`,
    )
    .join("; ");
}

/** A small type in one bracket, only at its first mention on the page. */
function inlineType(
  type: ReferencedType,
  limit: number,
  inlined: Set<string>,
): string[] {
  const parts = type.fields
    ? type.fields.map((f) => `${f.name}${f.optional ? "?" : ""}: ${f.type}`)
    : (type.members ?? []).map((m) => m.name);
  const text = type.fields
    ? ` {${parts.join("; ")}}`
    : ` (${lastName(type)}.${parts.join(" | .")})`;
  if (
    parts.length === 0 ||
    parts.length > MAX_INLINE_NAMES ||
    text.length > limit ||
    inlined.has(type.importPath)
  ) {
    return [];
  }
  inlined.add(type.importPath);
  return [text];
}

/** Default, deprecation and summary behind a declaration. */
function trailer(docs: Docs, docLength: number, defaultLength: number): string {
  const text = docs.default?.replace(/\.$/, "") ?? "";
  const fits = text.length <= defaultLength || defaultLength >= MIN_CUT_DEFAULT;
  const value =
    text && defaultLength > 0 && fits
      ? ` [${shorten(text, defaultLength)}]`
      : "";
  // The marker stays at every detail level, its text only while docs do.
  const deprecated =
    docs.deprecated === undefined
      ? ""
      : docLength > 0
        ? ` (${shorten(deprecation(docs), docLength)})`
        : " (deprecated)";
  const sentence =
    docLength === Infinity
      ? docs.summary
      : docs.summary?.replace(REGISTRY_LINK, "").trim();
  const summary =
    sentence && docLength > 0 ? ` - ${shorten(sentence, docLength)}` : "";
  return `${value}${deprecated}${summary}`;
}

function deprecation(docs: Docs): string {
  const text = docs.deprecated?.replace(/\s+/g, " ").replace(/^[-\s]+/, "");
  return text ? `deprecated: ${text}` : "deprecated";
}

/** One line per member, or a single line of names when docs are left out. */
function memberLines(
  members: ReadonlyArray<{ readonly name: string } & Docs>,
  docLength: number,
): string[] {
  if (docLength > 0) {
    return members.map((m) => `- ${m.name}${trailer(m, docLength, 0)}`);
  }
  return members.length > 0 ? [names(members)] : [];
}

function names(
  members: ReadonlyArray<{ readonly name: string } & Docs>,
): string {
  return members
    .map((m) => `${m.name}${m.deprecated === undefined ? "" : " (deprecated)"}`)
    .join(", ");
}

function methodLine(method: MethodDoc, level: Detail, owner?: string): string {
  const prefix = owner ? `${owner.split(".").pop()}.` : "";
  return `- ${prefix}${signature(method, level.types)}${trailer(method, level.methodDocs, 0)}`;
}

function signature(method: MethodDoc, types = true): string {
  return `${method.name}(${parameters(method.parameters, types)}): ${method.returns}`;
}

function parameters(params: MethodDoc["parameters"], types = true): string {
  return params
    .map((p) => {
      const name = `${p.variadic ? "..." : ""}${p.name}${p.optional && !p.variadic ? "?" : ""}`;
      return types ? `${name}: ${p.type}${p.variadic ? "[]" : ""}` : name;
    })
    .join(", ");
}

function lastName(type: ReferencedType): string {
  return type.importPath.split(".").pop()!;
}
