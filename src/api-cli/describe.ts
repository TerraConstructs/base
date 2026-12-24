import type {
  JsiiDocs,
  JsiiMethod,
  JsiiProperty,
  JsiiType,
  JsiiTypeReference,
} from "./assembly";
import type { Library } from "./library";

/** Documentation fields shared by types and members; absent when empty. */
export interface Docs {
  readonly summary?: string;
  readonly remarks?: string;
  readonly default?: string;
  readonly deprecated?: string;
}

export interface FieldDoc extends Docs {
  readonly name: string;
  readonly type: string;
  readonly optional: boolean;
  readonly readonly?: boolean;
  /** Import path of the declaring type, when the field is inherited. */
  readonly inheritedFrom?: string;
  /** Whether a base that all AWS constructs share declares the field. */
  readonly common: boolean;
  /** Library types that the field mentions, one level deep. */
  readonly types: readonly ReferencedType[];
}

export interface ReferencedType extends Docs {
  readonly importPath: string;
  readonly kind: "enum" | "struct" | "class" | "interface";
  /** Enum members, or the static members of a class that return the class. */
  readonly members?: ReadonlyArray<{ readonly name: string } & Docs>;
  /** Fields of a struct. */
  readonly fields?: ReadonlyArray<
    {
      readonly name: string;
      readonly type: string;
      readonly optional: boolean;
    } & Docs
  >;
}

export interface MethodDoc extends Docs {
  readonly name: string;
  readonly parameters: ReadonlyArray<{
    readonly name: string;
    readonly type: string;
    readonly optional: boolean;
    readonly variadic: boolean;
    readonly summary?: string;
  }>;
  readonly returns: string;
  readonly inheritedFrom?: string;
  /** Whether a base that all AWS constructs share declares the method. */
  readonly common: boolean;
}

export interface TypeDoc extends Docs {
  readonly fqn: string;
  readonly importPath: string;
  readonly aliases: readonly string[];
  readonly kind: "enum" | "struct" | "class" | "interface";
  readonly construct: boolean;
  readonly abstract: boolean;
  readonly service?: string;
  readonly typings?: string;
  readonly bases: readonly string[];
  readonly example?: string;
  /** Constructor parameters; absent without a public constructor. */
  readonly constructorParameters?: MethodDoc["parameters"];
  /** Import path of the struct that `props` flattens. */
  readonly propsType?: string;
  readonly props: readonly FieldDoc[];
  readonly staticMethods: readonly MethodDoc[];
  readonly staticProperties: readonly FieldDoc[];
  readonly methods: readonly MethodDoc[];
  /** Instance properties of a class or a behavioral interface. */
  readonly properties: readonly FieldDoc[];
  readonly enumMembers: ReadonlyArray<{ readonly name: string } & Docs>;
  /** Inherited types whose fields are not listed. */
  readonly unknownBases: readonly string[];
}

/** Collects everything the lookup shows about a type. */
export function describeType(library: Library, type: JsiiType): TypeDoc {
  const namespace = type.namespace ?? "";
  const isStruct = library.isStruct(type);
  const initializer =
    type.kind === "class" ? library.initializerOf(type) : undefined;
  const propsStruct = isStruct ? type : constructorStruct(library, type);
  const fields = (
    members: ReturnType<Library["propertiesOf"]>,
    owner: JsiiType,
  ) =>
    members.map(({ member, from }) =>
      describeField(
        library,
        member,
        namespace,
        from === owner ? undefined : from,
      ),
    );
  const methods = library
    .methodsOf(type)
    .map(({ member, from }) =>
      describeMethod(
        library,
        member,
        namespace,
        from === type ? undefined : from,
      ),
    );
  const isStatic = library.methodsOf(type).map(({ member }) => member.static);
  const properties = isStruct ? [] : library.propertiesOf(type);

  return {
    fqn: type.fqn,
    importPath: library.importPath(type.fqn),
    aliases: library.aliasesOf(type),
    kind: kindOf(library, type),
    construct: library.isConstruct(type),
    abstract: type.abstract ?? false,
    service: library.serviceOf(type),
    typings: type.locationInModule?.filename
      .replace(/^src\//, "lib/")
      .replace(/\.ts$/, ".d.ts"),
    bases: library.baseClasses(type).map((fqn) => library.importPath(fqn)),
    ...docsOf(type.docs),
    example: type.docs?.example,
    constructorParameters:
      initializer && !initializer.protected
        ? describeParameters(library, initializer.parameters, namespace)
        : undefined,
    propsType: propsStruct && library.importPath(propsStruct.fqn),
    props: propsStruct
      ? fields(library.propertiesOf(propsStruct), propsStruct).sort(
          (a, b) => Number(a.optional) - Number(b.optional),
        )
      : [],
    staticMethods: methods.filter((_, i) => isStatic[i]),
    staticProperties: fields(
      properties.filter(({ member }) => member.static),
      type,
    ),
    methods: methods.filter((_, i) => !isStatic[i]),
    properties: fields(
      properties.filter(({ member }) => !member.static),
      type,
    ),
    enumMembers: (type.members ?? []).map(({ name, docs }) => ({
      name,
      ...docsOf(docs),
    })),
    unknownBases: propsStruct
      ? library.unknownBases(propsStruct).map((fqn) => library.importPath(fqn))
      : [],
  };
}

/** The last constructor parameter that is a struct, by convention the props. */
function constructorStruct(
  library: Library,
  type: JsiiType,
): JsiiType | undefined {
  if (type.kind !== "class") {
    return undefined;
  }
  return (library.initializerOf(type)?.parameters ?? [])
    .map((parameter) => library.get(parameter.type.fqn))
    .filter((parameterType) => library.isStruct(parameterType))
    .pop();
}

function kindOf(library: Library, type: JsiiType): TypeDoc["kind"] {
  return library.isStruct(type) ? "struct" : (type.kind as TypeDoc["kind"]);
}

function docsOf(docs: JsiiDocs | undefined): Docs {
  return {
    summary: oneLine(docs?.summary),
    remarks: docs?.remarks?.trim() || undefined,
    // The library writes prose defaults as a list item: `- no alias`.
    default: oneLine(docs?.default)?.replace(/^- /, ""),
    deprecated: docs?.deprecated,
  };
}

function oneLine(text: string | undefined): string | undefined {
  return text?.replace(/\s+/g, " ").trim() || undefined;
}

function describeField(
  library: Library,
  property: JsiiProperty,
  namespace: string,
  from: JsiiType | undefined,
): FieldDoc {
  return {
    name: property.name,
    type: library.typeName(property.type, namespace),
    optional: property.optional ?? false,
    readonly: property.immutable,
    ...docsOf(property.docs),
    inheritedFrom: from && library.importPath(from.fqn),
    common: from !== undefined && library.isFramework(from),
    types: describeReferences(library, property.type, namespace),
  };
}

function describeReferences(
  library: Library,
  ref: JsiiTypeReference,
  namespace: string,
): ReferencedType[] {
  return library.referencedTypes(ref).map((type) => ({
    importPath: library.importPath(type.fqn),
    kind: kindOf(library, type),
    ...docsOf(type.docs),
    members:
      type.kind === "enum"
        ? (type.members ?? []).map(({ name, docs }) => ({
            name,
            ...docsOf(docs),
          }))
        : type.kind === "class"
          ? factoriesOf(library, type)
          : undefined,
    fields: library.isStruct(type)
      ? library.propertiesOf(type).map(({ member }) => ({
          name: member.name,
          type: library.typeName(member.type, namespace),
          optional: member.optional ?? false,
          ...docsOf(member.docs),
        }))
      : undefined,
  }));
}

/** Static members that return the class itself, the way to get a value of it. */
function factoriesOf(
  library: Library,
  type: JsiiType,
): Array<{ name: string } & Docs> {
  const bases = [type.fqn, ...library.baseClasses(type)];
  const returnsSelf = (ref: JsiiTypeReference | undefined) => {
    // A factory can return a subclass, as `Code.fromAsset` does.
    const result = library.get(ref?.fqn);
    return (
      result !== undefined &&
      (bases.includes(result.fqn) ||
        library.baseClasses(result).includes(type.fqn))
    );
  };
  return [
    ...(type.methods ?? [])
      .filter((m) => m.static && !m.protected && returnsSelf(m.returns?.type))
      .map((m) => ({ name: `${m.name}()`, ...docsOf(m.docs) })),
    ...(type.properties ?? [])
      .filter((p) => p.static && !p.protected && returnsSelf(p.type))
      .map((p) => ({ name: p.name, ...docsOf(p.docs) })),
  ];
}

function describeParameters(
  library: Library,
  parameters: JsiiMethod["parameters"],
  namespace: string,
): MethodDoc["parameters"] {
  return (parameters ?? []).map((parameter) => ({
    name: parameter.name,
    type: library.typeName(parameter.type, namespace),
    optional: parameter.optional ?? false,
    variadic: parameter.variadic ?? false,
    summary: oneLine(parameter.docs?.summary),
  }));
}

function describeMethod(
  library: Library,
  method: JsiiMethod,
  namespace: string,
  from: JsiiType | undefined,
): MethodDoc {
  const returns = method.returns;
  return {
    name: method.name,
    parameters: describeParameters(library, method.parameters, namespace),
    returns: returns
      ? library.typeName(returns.type, namespace) +
        (returns.optional ? " | undefined" : "")
      : "void",
    ...docsOf(method.docs),
    inheritedFrom: from && library.importPath(from.fqn),
    common: from !== undefined && library.isFramework(from),
  };
}
