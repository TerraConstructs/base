import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { Assembly } from "@jsii/spec";
import * as ts from "typescript";
import {
  LlmsTxtData,
  renderLlmsTxt,
  serviceOf,
} from "../../projenrc/agent-docs/llms-txt";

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

function render(assembly: Assembly, overrides: Partial<LlmsTxtData> = {}) {
  return renderLlmsTxt({
    assembly,
    dependencies: [constructsAssembly],
    skeleton: "const skeleton = true;\n",
    readSource: (file) => (file.endsWith("queue.ts") ? UPSTREAM_QUEUE : ""),
    data: { ...data, ...overrides },
  });
}

describe("renderLlmsTxt", () => {
  test("lists instantiable constructs with props, summary and typings", () => {
    const result = render(fixture());
    expect(result.constructCount).toBe(1);
    expect(result.unassigned).toEqual([]);
    expect(result.typings).toContain("lib/aws/notify/queue.d.ts");
    // The props interface comes from the constructor inherited from QueueBase.
    expect(result.content).toContain(
      "- `aws.notify.Queue` (QueueProps): A new queue. [queue.d.ts]",
    );
    expect(result.content).toContain(
      "Other classes (helpers and abstract bases): QueueBase",
    );
  });

  test("follows the llms.txt layout", () => {
    const { content } = render(fixture());
    expect(content).toMatch(/^# lib\n\n> .+\n\n## Importing\n/);
    expect(content.match(/^## .+$/gm)).toEqual([
      "## Importing",
      "## AWS service to namespace",
      "## Common non-construct classes",
      "## Constructs",
      "## More",
    ]);
    expect(content).toContain("```ts\nconst skeleton = true;\n```");
    expect(content).toContain("- SQS: `aws.notify` (Queue)");
    expect(content).toContain("- Lambda: `aws.compute` (functions)");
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
    const source = ts.createSourceFile(
      entry,
      fs.readFileSync(entry, "utf-8"),
      ts.ScriptTarget.ES2022,
    );
    for (const statement of source.statements) {
      if (
        ts.isExportDeclaration(statement) &&
        statement.moduleSpecifier &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text.startsWith(".")
      ) {
        const base = path.resolve(
          path.dirname(entry),
          statement.moduleSpecifier.text,
        );
        const file = [`${base}.ts`, path.join(base, "index.ts")].find((f) =>
          fs.existsSync(f),
        );
        if (file) {
          publicSourceFiles(file, seen);
        }
      }
    }
  }
  return [...seen];
}
