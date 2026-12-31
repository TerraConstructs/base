import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Assembly } from "@jsii/spec";
import { Construct } from "constructs";
import {
  DEFAULT_DATA,
  LlmsTxtData,
  renderLlmsTxt,
  serviceOf,
} from "../../projenrc/agent-docs/llms-txt";
import {
  readServiceAliases,
  reExportsOf,
  ServiceAlias,
} from "../../projenrc/agent-docs/service-aliases";
import * as terraconstructs from "../../src";
import * as serviceAliases from "../../src/aws/service-aliases";

const root = path.resolve(__dirname, "..", "..");

const data: LlmsTxtData = {
  upstreamModuleService: { "aws-sqs": "SQS" },
  pathService: [["src/aws/compute/runtime", "Lambda"]],
  namespaceNotes: { "aws.compute": "functions" },
  entryPoints: ["aws.compute.Runtime"],
};

const UPSTREAM_QUEUE =
  "// https://github.com/aws/aws-cdk/blob/v2.0.0/packages/aws-cdk-lib/aws-sqs/lib/queue.ts";

function classType(
  namespace: string,
  name: string,
  file: string,
  extra: object = {},
) {
  return {
    assembly: "lib",
    kind: "class",
    fqn: `lib.${namespace}.${name}`,
    name,
    namespace,
    locationInModule: { filename: file, line: 1 },
    ...extra,
  };
}

const initializer = {
  parameters: [
    { name: "scope", type: { fqn: "constructs.Construct" } },
    { name: "id", type: { primitive: "string" } },
    { name: "props", type: { fqn: "lib.aws.notify.QueueProps" } },
  ],
};

function fixture(): Assembly {
  const types = [
    classType("aws.notify", "QueueBase", "src/aws/notify/queue.ts", {
      abstract: true,
      base: "constructs.Construct",
      initializer,
    }),
    classType("aws.notify", "Queue", "src/aws/notify/queue.ts", {
      base: "lib.aws.notify.QueueBase",
      docs: { summary: "A new\n queue." },
    }),
    classType("aws.notify", "OldQueue", "src/aws/notify/queue.ts", {
      base: "lib.aws.notify.QueueBase",
      docs: { summary: "An old queue.", deprecated: "use Queue" },
    }),
    classType("aws.notify", "OldHelper", "src/aws/notify/queue.ts", {
      docs: { deprecated: "use Queue" },
    }),
    classType("aws.compute", "Runtime", "src/aws/compute/runtime.ts", {
      docs: { summary: `Runtime ${"word ".repeat(60)}` },
    }),
    {
      assembly: "lib",
      kind: "interface",
      datatype: true,
      fqn: "lib.aws.notify.QueueProps",
      name: "QueueProps",
      namespace: "aws.notify",
    },
  ];
  return {
    name: "lib",
    submodules: {
      "lib.aws.notify": { symbolId: "src/aws/notify/index:" },
      "lib.aws.compute": { symbolId: "src/aws/compute/index:" },
    },
    types: Object.fromEntries(types.map((t) => [t.fqn, t])),
  } as unknown as Assembly;
}

const constructsAssembly = {
  name: "constructs",
  types: {
    "constructs.Construct": {
      assembly: "constructs",
      kind: "class",
      fqn: "constructs.Construct",
      name: "Construct",
    },
  },
} as unknown as Assembly;

function render(
  assembly: Assembly,
  overrides: Partial<LlmsTxtData> = {},
  aliases: ServiceAlias[] = [],
) {
  return renderLlmsTxt({
    assembly,
    dependencies: [constructsAssembly],
    skeleton: "const skeleton = true;\n",
    readSource: (file) => (file.endsWith("queue.ts") ? UPSTREAM_QUEUE : ""),
    aliases,
    data: { ...data, ...overrides },
  });
}

describe("renderLlmsTxt", () => {
  test("lists instantiable constructs with props, summary and typings", () => {
    const result = render(fixture());
    expect(result.constructCount).toBe(2);
    expect(result.unassigned).toEqual([]);
    expect(result.typings).toContain("lib/aws/notify/queue.d.ts");
    // The props interface comes from the constructor inherited from QueueBase.
    expect(result.content).toContain(
      "- `aws.notify.Queue` (QueueProps): A new queue. [queue.d.ts]",
    );
    expect(result.content).toContain(
      "Other classes (helpers and abstract bases): OldHelper (deprecated), QueueBase",
    );
  });

  test("follows the llms.txt layout", () => {
    const { content } = render(fixture());
    expect(content).toMatch(/^# lib\n\n> .+\n\n## Look up an API\n/);
    expect(content.match(/^## .+$/gm)).toEqual([
      "## Look up an API",
      "## Importing",
      "## AWS service to namespace",
      "## Common non-construct classes",
      "## Constructs",
      "## More",
    ]);
    expect(content).toContain("```ts\nconst skeleton = true;\n```");
    expect(content).toContain("- SQS: `aws.notify` (OldQueue, Queue)");
    expect(content).toContain("- Lambda: `aws.compute` (functions)");
  });

  test("marks deprecated constructs", () => {
    expect(render(fixture()).content).toContain(
      "- `aws.notify.OldQueue` (QueueProps) (deprecated): An old queue. [queue.d.ts]",
    );
  });

  test("shows aliases in the service map only", () => {
    const { content, unmappedAliases } = render(fixture(), {}, [
      {
        importPath: "aws.sqs",
        namespaces: [],
        members: ["aws.notify.Queue"],
        typeFiles: [],
      },
      {
        importPath: "aws.lambda",
        namespaces: ["aws.compute"],
        members: [],
        typeFiles: [],
      },
    ]);
    expect(unmappedAliases).toEqual([]);
    expect(content).toContain(
      "- SQS: `aws.notify` (OldQueue); `aws.notify` = `aws.sqs` (Queue)",
    );
    expect(content).toContain(
      "- Lambda: `aws.compute` = `aws.lambda` (functions)",
    );
    expect(content).toContain("are the same class");
    expect(content).not.toContain("- `aws.sqs");
  });

  test("reports aliases that the service map does not show", () => {
    const alias = {
      namespaces: [],
      members: ["aws.notify.QueueBase"],
      typeFiles: [],
    };
    expect(
      render(fixture(), {}, [{ importPath: "aws.extra", ...alias }])
        .unmappedAliases,
    ).toEqual(["aws.extra"]);
  });

  test("shortens long summaries at a word boundary", () => {
    expect(render(fixture()).content).toMatch(
      /^- `aws\.compute\.Runtime`: Runtime (word )+word\.\.\. \[/m,
    );
  });

  test("reports classes without a service", () => {
    expect(render(fixture(), { pathService: [] }).unassigned).toEqual([
      "aws.compute.Runtime",
    ]);
  });

  test("rejects entry points that are not in the assembly", () => {
    expect(() => render(fixture(), { entryPoints: ["aws.Nope"] })).toThrow(
      "Entry point aws.Nope is not in the assembly",
    );
  });
});

test("every source file with a public class has an AWS service", () => {
  const files = publicSourceFiles(path.join(root, "src", "index.ts"));
  const withClasses = files.filter((file) =>
    /^export (abstract )?class /m.test(fs.readFileSync(file, "utf-8")),
  );
  expect(withClasses.length).toBeGreaterThan(300);

  const unassigned = withClasses
    .map((file) => ({
      file: path.relative(root, file).split(path.sep).join("/"),
      source: fs.readFileSync(file, "utf-8"),
    }))
    .filter(({ file, source }) => serviceOf(file, source) === undefined)
    .map(({ file }) => file);
  // Fix a failure here in projenrc/agent-docs/service-map.ts.
  expect(unassigned).toEqual([]);
});

describe("service aliases of the library", () => {
  const aliases = readServiceAliases(root);

  test("are all read from the source files", () => {
    expect(aliases.map((a) => a.importPath).sort()).toEqual(
      Object.keys(serviceAliases)
        .map((name) => `aws.${name}`)
        .sort(),
    );
  });

  test("have members that are identical to the category members", () => {
    for (const { importPath, namespaces, members } of aliases) {
      for (const member of members) {
        const name = member.split(".").pop();
        expect(valueAt(`${importPath}.${name}`)).toBeDefined();
        expect(valueAt(`${importPath}.${name}`)).toBe(valueAt(member));
      }
      for (const namespace of namespaces) {
        expect(valueAt(importPath)).toBe(valueAt(namespace));
      }
    }
  });

  test("are all shown in the service map", () => {
    const { content, unmappedAliases } = renderLlmsTxt({
      assembly: assemblyFromSource(),
      dependencies: [constructsAssembly],
      skeleton: "",
      readSource: (file) => fs.readFileSync(path.join(root, file), "utf-8"),
      aliases,
      data: { ...DEFAULT_DATA, entryPoints: [] },
    });
    const map = content.split(/^## /m).find((s) => s.startsWith("AWS service"));
    // Fix a failure here in projenrc/agent-docs/service-map.ts.
    expect(unmappedAliases).toEqual([]);
    for (const { importPath } of aliases) {
      expect(map).toContain(` = \`${importPath}\` (`);
    }
  });
});

test("the skeleton synthesizes", () => {
  const outdir = fs.mkdtempSync(path.join(os.tmpdir(), "llms-txt-skeleton-"));
  const previous = process.env.CDKTF_OUTDIR;
  process.env.CDKTF_OUTDIR = outdir;
  try {
    // The skeleton imports the package by the name that consumers use.
    jest.doMock("terraconstructs", () => jest.requireActual("../../src"), {
      virtual: true,
    });
    jest.requireActual("../../projenrc/agent-docs/skeleton");
    const stack = JSON.parse(
      fs.readFileSync(
        path.join(outdir, "stacks", "my-stack", "cdk.tf.json"),
        "utf-8",
      ),
    );
    expect(Object.keys(stack.resource)).toEqual(
      expect.arrayContaining(["aws_sqs_queue", "aws_lambda_function"]),
    );
  } finally {
    if (previous === undefined) {
      delete process.env.CDKTF_OUTDIR;
    } else {
      process.env.CDKTF_OUTDIR = previous;
    }
    fs.rmSync(outdir, { recursive: true, force: true });
  }
});

/** Follows the relative re-exports of a module, including the module itself. */
function publicSourceFiles(entry: string, seen = new Set<string>()): string[] {
  if (!seen.has(entry)) {
    seen.add(entry);
    reExportsOf(entry).forEach(({ file }) => publicSourceFiles(file, seen));
  }
  return [...seen];
}

/** Value of the loaded library at an import path such as `aws.compute.Vpc`. */
function valueAt(importPath: string): unknown {
  return importPath
    .split(".")
    .reduce<any>((value, name) => value?.[name], terraconstructs);
}

/**
 * The namespaces and classes of the library as a jsii assembly. The test must
 * not read `.jsii`, because jest runs without a prior compile.
 */
function assemblyFromSource(): Assembly {
  const submodules: Record<string, object> = {};
  const types: Record<string, object> = {};
  const visit = (file: string, namespace: string) => {
    const relative = path.relative(root, file).split(path.sep).join("/");
    const names = fs
      .readFileSync(file, "utf-8")
      .matchAll(/^export (abstract )?class (\w+)/gm);
    for (const [, abstract, name] of names) {
      const value = valueAt(namespace ? `${namespace}.${name}` : name);
      const isConstruct =
        typeof value === "function" && value.prototype instanceof Construct;
      types[`lib.${namespace}.${name}`] = {
        ...classType(namespace, name, relative),
        abstract: abstract !== undefined,
        base: isConstruct ? "constructs.Construct" : undefined,
      };
    }
    for (const target of reExportsOf(file)) {
      if (target.names) {
        continue;
      }
      if (target.namespace) {
        const child = [namespace, target.namespace].filter(Boolean).join(".");
        const index = path.relative(root, target.file).split(path.sep);
        submodules[`lib.${child}`] = {
          symbolId: `${index.join("/").replace(/\.ts$/, "")}:`,
        };
        visit(target.file, child);
      } else {
        visit(target.file, namespace);
      }
    }
  };
  visit(path.join(root, "src", "index.ts"), "");
  return { name: "lib", submodules, types } as unknown as Assembly;
}
