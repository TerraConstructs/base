import type {
  JsiiAssembly,
  JsiiMethod,
  JsiiProperty,
  JsiiType,
  JsiiTypeReference,
  LookupData,
} from "./assembly";

const CONSTRUCT_FQN = "constructs.Construct";
const MAX_SUGGESTIONS = 8;

/** Bases of every AWS construct. Pages show their members in short form. */
const FRAMEWORK_TYPES = ["aws.AwsConstructProps", "aws.AwsConstructBase"];

export type Resolution =
  | {
      readonly kind: "found";
      readonly type: JsiiType;
      /** Types of the same name that are not constructs. */
      readonly others: readonly JsiiType[];
      /** Constructs that carry the name behind the name of their service. */
      readonly near: readonly JsiiType[];
    }
  | { readonly kind: "ambiguous"; readonly candidates: readonly JsiiType[] }
  | {
      readonly kind: "missing";
      /** Import path of the known namespace that the query names. */
      readonly namespace?: string;
      readonly suggestions: readonly JsiiType[];
    };

export interface Inherited<T> {
  readonly member: T;
  /** Type that declares the member. */
  readonly from: JsiiType;
}

/** Query view of a jsii assembly. */
export class Library {
  public readonly name: string;
  public readonly types: readonly JsiiType[];
  public readonly data: LookupData;
  private readonly byFqn = new Map<string, JsiiType>();
  private readonly serviceByFile = new Map<string, string>();
  /** Normalized label and module names by service label. */
  private readonly serviceNames = new Map<string, readonly string[]>();
  private readonly submodules: readonly string[];
  private readonly framework: ReadonlySet<JsiiType>;

  constructor(assembly: JsiiAssembly, data: LookupData) {
    this.name = assembly.name;
    this.data = data;
    this.types = Object.values(assembly.types ?? {});
    this.submodules = Object.keys(assembly.submodules ?? {}).map((fqn) =>
      this.importPath(fqn),
    );
    for (const type of [...Object.values(data.externalTypes), ...this.types]) {
      this.byFqn.set(type.fqn, type);
    }
    for (const { label, modules, files } of data.services) {
      this.serviceNames.set(label, [label, ...modules].map(normalize));
      files.forEach((file) => this.serviceByFile.set(file, label));
    }
    this.framework = new Set(
      FRAMEWORK_TYPES.flatMap((importPath) => {
        const type = this.get(`${this.name}.${importPath}`);
        return type ? this.lineage(type) : [];
      }),
    );
  }

  public get(fqn: string | undefined): JsiiType | undefined {
    return fqn === undefined ? undefined : this.byFqn.get(fqn);
  }

  /** Path below the package import; fqns of other packages stay as they are. */
  public importPath(fqn: string): string {
    const prefix = `${this.name}.`;
    return fqn.startsWith(prefix) ? fqn.slice(prefix.length) : fqn;
  }

  /** Whether the type is a base that all AWS constructs share. */
  public isFramework(type: JsiiType): boolean {
    return this.framework.has(type);
  }

  public serviceOf(type: JsiiType): string | undefined {
    return this.serviceByFile.get(type.locationInModule?.filename ?? "");
  }

  /** Import paths of a type below the service-named namespaces. */
  public aliasesOf(type: JsiiType): string[] {
    return this.data.aliases
      .filter((alias) => this.aliasExposes(alias, type))
      .map((alias) => `${alias.importPath}.${type.name}`);
  }

  /** Import path below the given namespace if that exposes the type. */
  public importPathIn(namespace: string | undefined, type: JsiiType): string {
    const wanted = `${namespace}.${type.name}`;
    return this.aliasesOf(type).includes(wanted)
      ? wanted
      : this.importPath(type.fqn);
  }

  /** Import paths of the category namespaces. */
  public namespaces(): string[] {
    const used = this.types.map((type) => type.namespace ?? "");
    return [...new Set([...this.submodules, ...used])]
      .filter((namespace) => namespace !== "")
      .sort(compare);
  }

  /**
   * Types of a namespace, accepting category names and service names, with or
   * without the leading `aws.`. Returns undefined for an unknown namespace.
   */
  public typesInNamespace(
    query: string,
  ): { importPath: string; types: JsiiType[] } | undefined {
    const wanted = this.importPath(query).toLowerCase();
    const matches = (importPath: string) =>
      [wanted, `aws.${wanted}`].includes(importPath.toLowerCase());
    const namespace = this.namespaces().find(matches);
    if (namespace) {
      return {
        importPath: namespace,
        types: this.types.filter((type) => type.namespace === namespace),
      };
    }
    const alias = this.data.aliases.find((a) => matches(a.importPath));
    return (
      alias && {
        importPath: alias.importPath,
        types: this.types.filter((type) => this.aliasExposes(alias, type)),
      }
    );
  }

  /** Labels of the services whose label, module or alias holds the text. */
  public matchServices(text: string): string[] {
    const wanted = normalize(text);
    if (wanted === "") {
      return [];
    }
    const names = [...this.serviceNames].map(([label, all]) => ({
      label,
      names: all,
    }));
    const exact = names.filter((s) => s.names.includes(wanted));
    const matching =
      exact.length > 0
        ? exact
        : names.filter((s) => s.names.some((name) => name.includes(wanted)));
    return matching.map((s) => s.label);
  }

  /**
   * Finds a type by name, import path, fqn or service alias. A namespace in
   * the query takes precedence over other paths with the same ending, an
   * exact-case match over a case-insensitive one, and a construct over helpers
   * of the same name.
   */
  public resolve(query: string): Resolution {
    // A fqn is complete: `lib.Errors` must not match `lib.aws.compute.Errors`.
    const byFqn = this.get(query);
    if (byFqn && this.types.includes(byFqn)) {
      return { kind: "found", type: byFqn, others: [], near: [] };
    }
    const wanted = this.importPath(query);
    const qualifier = wanted.split(".").slice(0, -1).join(".");
    const namespace = this.typesInNamespace(qualifier);
    return (
      (namespace && this.find(wanted, namespace.types)) ??
      this.find(wanted, this.types) ?? {
        kind: "missing",
        namespace: namespace?.importPath,
        suggestions: this.suggest(wanted, new Set(namespace?.types)),
      }
    );
  }

  private find(
    wanted: string,
    types: readonly JsiiType[],
  ): Resolution | undefined {
    for (const fold of [(s: string) => s, (s: string) => s.toLowerCase()]) {
      const candidates = types.filter((type) =>
        this.isNamed(type, fold(wanted), fold),
      );
      const constructs = candidates.filter((type) => this.isConstruct(type));
      const [type] = candidates.length === 1 ? candidates : constructs;
      if (candidates.length === 1 || constructs.length === 1) {
        const others = this.rank(candidates.filter((other) => other !== type));
        const near = wanted.includes(".") ? [] : this.nearMatches(type);
        return { kind: "found", type, others, near };
      }
      if (candidates.length > 1) {
        return { kind: "ambiguous", candidates: this.rank(candidates) };
      }
    }
    return undefined;
  }

  /** Constructs of other services named `<Service><name of the type>`. */
  private nearMatches(type: JsiiType): JsiiType[] {
    const service = this.serviceOf(type);
    return this.rank(
      this.types.filter(
        (other) =>
          this.serviceOf(other) !== service &&
          this.isConstruct(other) &&
          this.hasServicePrefix(other, normalize(type.name)),
      ),
    );
  }

  /** Whether the type is called `name` behind the name of its own service. */
  private hasServicePrefix(type: JsiiType, name: string): boolean {
    const services = this.serviceNames.get(this.serviceOf(type) ?? "") ?? [];
    return services.some((s) => normalize(type.name) === `${s}${name}`);
  }

  public isStruct(type: JsiiType | undefined): boolean {
    return type?.kind === "interface" && type.datatype === true;
  }

  public isConstruct(type: JsiiType): boolean {
    let fqn: string | undefined = type.fqn;
    while (fqn) {
      // cdktn's element classes are constructs themselves.
      if (fqn === CONSTRUCT_FQN || /^cdktn\.Terraform/.test(fqn)) {
        return true;
      }
      const current = this.get(fqn);
      fqn = current?.kind === "class" ? current.base : undefined;
    }
    return false;
  }

  /** Base classes, nearest first. The last one can belong to a dependency. */
  public baseClasses(type: JsiiType): string[] {
    const result: string[] = [];
    let fqn = type.base;
    while (fqn) {
      result.push(fqn);
      fqn = this.get(fqn)?.base;
    }
    return result;
  }

  /** The constructor, which a class can inherit. */
  public initializerOf(type: JsiiType): JsiiType["initializer"] {
    let current: JsiiType | undefined = type;
    while (current && !current.initializer) {
      current = this.get(current.base);
    }
    return current?.initializer;
  }

  /** Public properties including inherited ones, nearest declaration first. */
  public propertiesOf(type: JsiiType): Inherited<JsiiProperty>[] {
    return this.collect(type, (t) => t.properties);
  }

  /** Public methods including inherited ones, nearest declaration first. */
  public methodsOf(type: JsiiType): Inherited<JsiiMethod>[] {
    return this.collect(type, (t) => t.methods);
  }

  /** Inherited types without metadata here, so their members are unknown. */
  public unknownBases(type: JsiiType): string[] {
    const missing = new Set<string>();
    this.lineage(type, missing);
    return [...missing];
  }

  /** TypeScript notation of a type, relative to a namespace. */
  public typeName(ref: JsiiTypeReference, namespace = ""): string {
    if (ref.fqn) {
      const type = this.get(ref.fqn);
      if (type && (type.namespace ?? "") === namespace) {
        return this.importPath(ref.fqn).split(".").pop()!;
      }
      return this.importPath(ref.fqn).replace(/^constructs\./, "");
    }
    if (ref.collection) {
      const element = this.typeName(ref.collection.elementtype, namespace);
      if (ref.collection.kind === "map") {
        return `Record<string, ${element}>`;
      }
      return / [|&] /.test(element) ? `(${element})[]` : `${element}[]`;
    }
    const parts = ref.union?.types ?? ref.intersection?.types;
    if (parts) {
      return parts
        .map((part) => this.typeName(part, namespace))
        .join(ref.union ? " | " : " & ");
    }
    return ref.primitive === "date" ? "Date" : (ref.primitive ?? "any");
  }

  /** Library types that a type reference mentions. */
  public referencedTypes(ref: JsiiTypeReference): JsiiType[] {
    if (ref.collection) {
      return this.referencedTypes(ref.collection.elementtype);
    }
    const parts = ref.union?.types ?? ref.intersection?.types;
    if (parts) {
      return parts.flatMap((part) => this.referencedTypes(part));
    }
    const type = this.get(ref.fqn);
    return type ? [type] : [];
  }

  /** Orders constructs before helper classes before all other types. */
  public rank(types: readonly JsiiType[]): JsiiType[] {
    return [...types].sort(
      (a, b) => this.weight(a) - this.weight(b) || compare(a.fqn, b.fqn),
    );
  }

  private aliasExposes(
    alias: LookupData["aliases"][number],
    type: JsiiType,
  ): boolean {
    return (
      alias.namespaces.includes(type.namespace ?? "") ||
      alias.members.includes(this.importPath(type.fqn)) ||
      alias.typeFiles.includes(type.locationInModule?.filename ?? "")
    );
  }

  private isNamed(
    type: JsiiType,
    wanted: string,
    fold: (value: string) => string,
  ): boolean {
    if (fold(type.name) !== wanted.split(".").pop()) {
      return false;
    }
    // A partial path such as `lambda.Runtime` is enough.
    return [this.importPath(type.fqn), ...this.aliasesOf(type)].some(
      (importPath) => `.${fold(importPath)}`.endsWith(`.${wanted}`),
    );
  }

  /** Similar names; types of the queried namespace go first, then constructs. */
  private suggest(query: string, inside: ReadonlySet<JsiiType>): JsiiType[] {
    const wanted = normalize(query.split(".").pop() ?? "");
    if (wanted === "") {
      return [];
    }
    const ranked = this.types
      .flatMap((type) => {
        const name = normalize(type.name);
        const distance = editDistance(wanted, name);
        // A contained name counts as close, whatever the length difference.
        const contained =
          name.includes(wanted) || (name.length > 3 && wanted.includes(name));
        if (!contained && distance > Math.max(2, wanted.length / 4)) {
          return [];
        }
        const score =
          (this.hasServicePrefix(type, wanted) ? 0 : Math.min(distance, 3)) +
          this.weight(type);
        return [{ type, score, distance }];
      })
      .sort(
        (a, b) =>
          a.score - b.score ||
          a.distance - b.distance ||
          compare(a.type.fqn, b.type.fqn),
      );
    const near = ranked.filter(({ type }) => inside.has(type));
    const far = ranked.filter(({ type }) => !inside.has(type));
    // The exact name in another namespace must not fall off a full list.
    const reserved = far[0]?.distance === 0 ? 1 : 0;
    return [...near.slice(0, MAX_SUGGESTIONS - reserved), ...far]
      .slice(0, MAX_SUGGESTIONS)
      .map(({ type }) => type);
  }

  private weight(type: JsiiType): number {
    const deprecated = type.docs?.deprecated === undefined ? 0 : 10;
    if (type.kind !== "class") {
      return deprecated + (type.kind === "enum" ? 3 : 4);
    }
    return deprecated + (type.abstract ? 2 : this.isConstruct(type) ? 0 : 1);
  }

  /** The type and everything it inherits from, nearest first. */
  private lineage(type: JsiiType, missing = new Set<string>()): JsiiType[] {
    const result = new Set<JsiiType>([type]);
    for (const current of result) {
      // A class already declares the members of the interfaces it implements.
      const parents =
        current.kind === "class" ? [current.base] : (current.interfaces ?? []);
      for (const fqn of parents) {
        const parent = this.get(fqn);
        if (parent) {
          result.add(parent);
        } else if (fqn) {
          missing.add(fqn);
        }
      }
    }
    return [...result];
  }

  private collect<
    T extends { name: string; protected?: boolean; static?: boolean },
  >(
    type: JsiiType,
    members: (type: JsiiType) => readonly T[] | undefined,
  ): Inherited<T>[] {
    const result = new Map<string, Inherited<T>>();
    for (const from of this.lineage(type)) {
      for (const member of members(from) ?? []) {
        const key = `${member.static ? "static " : ""}${member.name}`;
        if (!member.protected && !result.has(key)) {
          result.set(key, { member, from });
        }
      }
    }
    return [...result.values()];
  }
}

/** Drops case, spaces and punctuation, so `API Gateway` equals `apigateway`. */
export function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Locale-independent order. */
export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = row;
  }
  return previous[b.length];
}
