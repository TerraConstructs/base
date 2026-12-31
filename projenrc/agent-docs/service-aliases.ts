import * as fs from "fs";
import * as path from "path";
import * as ts from "typescript";

/**
 * Service-named namespace next to the category namespaces, for example
 * `aws.apigateway`. jsii does not model the aliases, so they are absent from
 * the assembly and are read from the source files instead.
 */
export interface ServiceAlias {
  /** Path below the package import, for example `aws.apigateway`. */
  readonly importPath: string;
  /** Category namespaces that the alias exposes as a whole. */
  readonly namespaces: readonly string[];
  /** Import paths of the values that the alias picks from category namespaces. */
  readonly members: readonly string[];
  /** Absolute paths of the source files of which the alias exports every type. */
  readonly typeFiles: readonly string[];
}

/** A re-export of another source file. */
export interface ReExport {
  /** Absolute path of the re-exported source file. */
  readonly file: string;
  /** Name in `export * as name`. */
  readonly namespace?: string;
  /** Names in `export { name as alias }`; undefined for `export *`. */
  readonly names?: ReadonlyArray<{ name: string; alias: string }>;
  readonly typeOnly: boolean;
}

/** Returns the relative re-exports of a source file. */
export function reExportsOf(file: string): ReExport[] {
  const source = ts.createSourceFile(
    file,
    fs.readFileSync(file, "utf-8"),
    ts.ScriptTarget.ES2022,
  );
  return source.statements.flatMap((statement) => {
    if (
      !ts.isExportDeclaration(statement) ||
      !statement.moduleSpecifier ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !statement.moduleSpecifier.text.startsWith(".")
    ) {
      return [];
    }
    const base = path.resolve(
      path.dirname(file),
      statement.moduleSpecifier.text,
    );
    const target = [`${base}.ts`, path.join(base, "index.ts")].find((f) =>
      fs.existsSync(f),
    );
    if (!target) {
      throw new Error(`${file}: cannot resolve ${base}`);
    }
    const clause = statement.exportClause;
    return [
      {
        file: target,
        typeOnly: statement.isTypeOnly,
        namespace:
          clause && ts.isNamespaceExport(clause) ? clause.name.text : undefined,
        names:
          clause && ts.isNamedExports(clause)
            ? clause.elements.map((e) => ({
                name: (e.propertyName ?? e.name).text,
                alias: e.name.text,
              }))
            : undefined,
      },
    ];
  });
}

/** Maps the index file of every category namespace to its import path. */
function namespaceIndexFiles(
  file: string,
  importPath: string,
): Map<string, string> {
  const result = new Map([[file, importPath]]);
  for (const { file: target, namespace } of reExportsOf(file)) {
    if (namespace) {
      namespaceIndexFiles(target, `${importPath}.${namespace}`).forEach(
        (value, key) => result.set(key, value),
      );
    }
  }
  return result;
}

/**
 * Reads the aliases declared in `src/aws/service-aliases/index.ts`.
 *
 * @param root - package root
 */
export function readServiceAliases(root: string): ServiceAlias[] {
  const awsDirectory = path.join(root, "src", "aws");
  const categories = namespaceIndexFiles(
    path.join(awsDirectory, "index.ts"),
    "aws",
  );
  const categoryOf = (from: string, target: string) => {
    const category = categories.get(target);
    if (!category) {
      throw new Error(
        `${from}: ${target} is not the index file of a category namespace`,
      );
    }
    return category;
  };

  const index = path.join(awsDirectory, "service-aliases", "index.ts");
  return reExportsOf(index).flatMap<ServiceAlias>(
    ({ file, namespace, names }) => {
      if (namespace) {
        const reExports = reExportsOf(file);
        const typeFiles = reExports
          .filter((e) => e.typeOnly)
          .map((e) => e.file);
        const members = reExports
          .filter((e) => !e.typeOnly)
          .flatMap((e) => {
            if (!e.names) {
              throw new Error(`${file}: re-export values by name`);
            }
            const category = categoryOf(file, e.file);
            return e.names.map(({ name }) => `${category}.${name}`);
          });
        return [
          {
            importPath: `aws.${namespace}`,
            namespaces: [],
            members,
            typeFiles,
          },
        ];
      }
      if (!names) {
        throw new Error(`${index}: every alias needs a name`);
      }
      return names.map(({ name, alias }) => ({
        importPath: `aws.${alias}`,
        namespaces: [`${categoryOf(index, file)}.${name}`],
        members: [],
        typeFiles: [],
      }));
    },
  );
}
