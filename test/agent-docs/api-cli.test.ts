import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { gzipSync } from "zlib";
import {
  JsiiAssembly,
  LookupData,
  readAssembly,
} from "../../src/api-cli/assembly";
import { HELP, run } from "../../src/api-cli/cli";
import { Library } from "../../src/api-cli/library";
import { PAGE_BUDGET } from "../../src/api-cli/render";

const string = { primitive: "string" };
const ref = (name: string) => ({ fqn: `lib.${name}` });

function type(importPath: string, kind: string, extra: object = {}) {
  const parts = importPath.split(".");
  const name = parts.pop()!;
  return {
    assembly: "lib",
    fqn: `lib.${importPath}`,
    name,
    namespace: parts.join(".") || undefined,
    kind,
    ...extra,
  };
}

const struct = (importPath: string, extra: object = {}) =>
  type(importPath, "interface", { datatype: true, ...extra });

const at = (filename: string) => ({ locationInModule: { filename, line: 1 } });

const constructor = (props: string, optional = false) => ({
  initializer: {
    parameters: [
      { name: "scope", type: { fqn: "constructs.Construct" } },
      { name: "id", type: string },
      { name: "props", type: ref(props), optional },
    ],
  },
});

const TYPES = [
  struct("RootProps", {
    interfaces: ["ext.MetaArguments"],
    properties: [{ name: "label", type: string, optional: true }],
  }),
  struct("aws.AwsConstructProps", {
    interfaces: ["lib.RootProps"],
    properties: [{ name: "region", type: string, optional: true }],
  }),
  type("aws.AwsConstructBase", "class", {
    abstract: true,
    base: "constructs.Construct",
    methods: [{ name: "frameworkMethod" }],
  }),
  type("aws.compute.ApiBase", "class", {
    abstract: true,
    base: "lib.aws.AwsConstructBase",
    ...constructor("aws.compute.ApiProps"),
    methods: [
      { name: "metric", returns: { type: string } },
      { name: "hidden", protected: true },
    ],
  }),
  type("aws.compute.Api", "class", {
    base: "lib.aws.compute.ApiBase",
    ...at("src/aws/compute/api.ts"),
    docs: {
      summary: "An HTTP front\n door.",
      example: "new aws.compute.Api(stack, 'Api');",
    },
    methods: [
      {
        name: "fromApiId",
        static: true,
        parameters: [{ name: "apiId", type: string }],
        returns: { type: ref("aws.compute.Api") },
      },
      {
        name: "addRoute",
        parameters: [
          { name: "route", type: string },
          { name: "verbs", type: string, variadic: true },
        ],
      },
    ],
    properties: [{ name: "url", type: string, immutable: true }],
  }),
  struct("aws.compute.SharedApiProps", {
    interfaces: ["lib.aws.AwsConstructProps"],
    properties: [
      {
        name: "mode",
        type: ref("aws.compute.Mode"),
        optional: true,
        docs: { default: "- Mode.FAST", summary: "Base docs." },
      },
      {
        name: "cors",
        type: ref("aws.compute.Cors"),
        optional: true,
        docs: { deprecated: "use `mode`", summary: "Cross-origin access." },
      },
    ],
  }),
  struct("aws.compute.ApiProps", {
    interfaces: ["lib.aws.compute.SharedApiProps"],
    ...at("src/aws/compute/api.ts"),
    properties: [
      {
        name: "tags",
        type: { collection: { kind: "map", elementtype: string } },
        optional: true,
      },
      { name: "apiName", type: string, docs: { summary: "Name of the API." } },
      {
        name: "mode",
        type: ref("aws.compute.Mode"),
        optional: true,
        docs: {
          default: "- Mode.FAST",
          summary: "How it runs.",
          remarks: "More about modes.",
        },
      },
    ],
  }),
  type("aws.compute.Mode", "enum", {
    members: [{ name: "FAST", docs: { summary: "Quick." } }, { name: "SAFE" }],
  }),
  struct("aws.compute.Cors", {
    properties: [
      {
        name: "origins",
        type: { collection: { kind: "array", elementtype: string } },
        docs: { summary: "Allowed origins." },
      },
    ],
  }),
  type("aws.compute.Alias", "class", { base: "constructs.Construct" }),
  type("aws.encryption.Alias", "class", { base: "constructs.Construct" }),
  type("aws.notify.Queue", "class", {
    base: "constructs.Construct",
    ...at("src/aws/notify/queue.ts"),
    docs: { summary: "Holds messages." },
  }),
  struct("aws.notify.QueueProps", at("src/aws/notify/queue.ts")),
  type("aws.notify.targets.Queue", "class", {
    docs: { summary: "Event rule target." },
  }),
  type("aws.edge.Worker", "class", {
    base: "constructs.Construct",
    ...at("src/aws/edge/worker.ts"),
  }),
  type("aws.compute.JobsWorker", "class", {
    base: "constructs.Construct",
    ...at("src/aws/compute/worker.ts"),
  }),
  type("aws.compute.WorkerUrl", "class", {
    base: "constructs.Construct",
    ...at("src/aws/compute/worker.ts"),
  }),
  type("aws.compute.SpotWorker", "class", {
    base: "constructs.Construct",
    ...at("src/aws/compute/worker.ts"),
  }),
  struct("aws.compute.JobsWorkerProps", at("src/aws/compute/worker.ts")),
];

const assembly = {
  name: "lib",
  submodules: { "lib.aws": {}, "lib.aws.compute": {}, "lib.aws.notify": {} },
  types: Object.fromEntries(TYPES.map((t) => [t.fqn, t])),
} as unknown as JsiiAssembly;

const data: LookupData = {
  services: [
    {
      label: "API Gateway",
      modules: ["apigateway"],
      files: ["src/aws/compute/api.ts"],
    },
    { label: "SQS", modules: ["sqs"], files: ["src/aws/notify/queue.ts"] },
    { label: "CDN", modules: ["cdn"], files: ["src/aws/edge/worker.ts"] },
    {
      label: "Batch Jobs",
      modules: ["jobs"],
      files: ["src/aws/compute/worker.ts"],
    },
  ],
  aliases: [
    {
      importPath: "aws.cdn",
      namespaces: ["aws.edge"],
      members: [],
      typeFiles: [],
    },
    {
      importPath: "aws.jobs",
      namespaces: [],
      members: [
        "aws.compute.JobsWorker",
        "aws.compute.WorkerUrl",
        "aws.compute.SpotWorker",
      ],
      typeFiles: ["src/aws/compute/worker.ts"],
    },
    {
      importPath: "aws.sqs",
      namespaces: [],
      members: ["aws.notify.Queue"],
      typeFiles: ["src/aws/notify/queue.ts"],
    },
    {
      importPath: "aws.apigateway",
      namespaces: [],
      members: ["aws.compute.Api"],
      typeFiles: [],
    },
    {
      importPath: "aws.events_targets",
      namespaces: ["aws.notify.targets"],
      members: [],
      typeFiles: [],
    },
  ],
  namespaceNotes: { "aws.compute": "functions and APIs" },
  externalTypes: {
    "ext.MetaArguments": {
      fqn: "ext.MetaArguments",
      name: "MetaArguments",
      kind: "interface",
      datatype: true,
      properties: [
        { name: "count", type: { primitive: "number" }, optional: true },
      ],
    },
  },
};

const library = new Library(assembly, data);
const api = (...argv: string[]) => run(argv, () => library);
const json = (...argv: string[]) => JSON.parse(api(...argv, "--json").output);

describe("name resolution", () => {
  test.each([
    ["Api", "lib.aws.compute.Api"],
    ["aws.compute.Api", "lib.aws.compute.Api"],
    ["lib.aws.compute.Api", "lib.aws.compute.Api"],
    ["aws.apigateway.Api", "lib.aws.compute.Api"],
    ["apigateway.Api", "lib.aws.compute.Api"],
    ["api", "lib.aws.compute.Api"],
    ["ApiProps", "lib.aws.compute.ApiProps"],
    ["aws.sqs.QueueProps", "lib.aws.notify.QueueProps"],
    ["events_targets.Queue", "lib.aws.notify.targets.Queue"],
    ["kms.Alias", undefined],
  ])("%s", (query, fqn) => {
    expect(json(query).fqn).toBe(fqn);
  });

  test("lists the candidates of an ambiguous name", () => {
    const { code, output } = api("Alias");
    expect(code).toBe(1);
    expect(output).toBe(
      '"Alias" is ambiguous. Use one of:\naws.compute.Alias\naws.encryption.Alias\n',
    );
    expect(json("Alias").candidates).toHaveLength(2);
  });

  test("prefers the only construct of a name and names the other types", () => {
    const { code, output } = api("Queue");
    expect(code).toBe(0);
    expect(output).toMatch(
      /^Other types of this name: aws\.notify\.targets\.Queue\n# lib\.aws\.notify\.Queue \(construct\)\n/,
    );
  });

  test("suggests similar names", () => {
    const { code, output } = api("Apis");
    expect(code).toBe(1);
    expect(output).toContain('"Apis" not found. Did you mean:');
    expect(output).toContain("aws.compute.Api - An HTTP front door.");
    expect(json("Quue").suggestions[0].importPath).toBe("aws.notify.Queue");
  });

  test.each(["jobs.Worker", "aws.jobs.Worker"])(
    "suggests the types of the queried alias first for %s",
    (query) => {
      const { code, output } = api(query);
      expect(code).toBe(1);
      expect(output.split("\n").slice(0, 6)).toEqual([
        `"${query}" not found in aws.jobs (terraconstructs names may differ from aws-cdk-lib). Did you mean:`,
        "aws.jobs.JobsWorker",
        "aws.jobs.WorkerUrl",
        "aws.jobs.SpotWorker",
        "aws.jobs.JobsWorkerProps",
        "aws.edge.Worker",
      ]);
      expect(json(query)).toMatchObject({
        namespace: "aws.jobs",
        suggestions: [
          {
            fqn: "lib.aws.compute.JobsWorker",
            importPath: "aws.jobs.JobsWorker",
          },
          {},
          {},
          {},
          {},
        ],
      });
    },
  );

  test("suggests the types of a queried category namespace first", () => {
    const { output } = api("aws.compute.Worker");
    expect(output).toContain("not found in aws.compute (");
    expect(output.split("\n")[1]).toBe("aws.compute.JobsWorker");
  });

  test("does not mention a namespace that the query does not name", () => {
    expect(api("nope.Worker").output).toMatch(/^"nope\.Worker" not found\. /);
    expect(api("Workr").output).toMatch(/^"Workr" not found\. /);
  });

  test("keeps the exact name of another namespace on a full list", () => {
    const types = [
      ...Array.from({ length: 12 }, (_, i) =>
        type(`aws.compute.Key${i}`, "class", { base: "constructs.Construct" }),
      ),
      type("aws.encryption.Key", "class", { base: "constructs.Construct" }),
    ];
    const full = new Library(
      {
        name: "lib",
        types: Object.fromEntries(types.map((t) => [t.fqn, t])),
      } as JsiiAssembly,
      data,
    );
    const { output } = run(["compute.Key"], () => full);
    const suggested = output.trimEnd().split("\n").slice(1, -1);
    expect(suggested).toHaveLength(8);
    expect(suggested[0]).toBe("aws.compute.Key0");
    expect(suggested[7]).toBe("aws.encryption.Key");
  });

  test("names the near match of another service before an exact match", () => {
    const { code, output } = api("Worker");
    expect(code).toBe(0);
    expect(output).toMatch(
      /^Also: aws\.jobs\.JobsWorker \(Batch Jobs\)\n# lib\.aws\.edge\.Worker \(construct\)\n/,
    );
    expect(json("Worker").also).toEqual([
      { importPath: "aws.jobs.JobsWorker", service: "Batch Jobs" },
    ]);
    expect(api("Worker", "--prop", "nope").output).toMatch(/^Also: /);
  });

  test.each(["cdn.Worker", "aws.edge.Worker", "jobs.JobsWorker", "Api"])(
    "shows only the page for the unambiguous %s",
    (query) => {
      const { code, output } = api(query);
      expect(code).toBe(0);
      expect(output).toMatch(/^# lib\./);
      expect(json(query).also).toEqual([]);
    },
  );
});

describe("type page", () => {
  const { code, output } = api("Api");

  test("shows import, constructor, members and example", () => {
    expect(code).toBe(0);
    expect(output).toContain('`import { aws } from "lib"`');
    expect(output).toContain("(same as `aws.apigateway.Api`)");
    // The constructor is inherited from ApiBase.
    expect(output).toContain(
      "`new aws.compute.Api(scope: Construct, id: string, props: ApiProps)`",
    );
    expect(output).toContain("- Api.fromApiId(apiId: string): Api");
    expect(output).toContain("- addRoute(route: string, ...verbs: string[])");
    expect(output).toContain("- metric(): string");
    expect(output).toContain("url: string");
    expect(output).toContain("new aws.compute.Api(stack, 'Api');");
    expect(output).not.toContain("hidden");
    expect(output).not.toContain("frameworkMethod");
  });

  test("flattens the props of all inherited interfaces", () => {
    const lines = output.split("\n").filter((line) => line.startsWith("- "));
    expect(lines.slice(0, 5)).toEqual([
      "- apiName: string - Name of the API.",
      "- tags?: Record<string, string>",
      "- mode?: Mode (Mode.FAST | .SAFE) [Mode.FAST] - How it runs.",
      "- cors?: Cors {origins: string[]} (deprecated: use `mode`) - Cross-origin access.",
      "- Common to all constructs (all optional): region?: string; label?: string; count?: number",
    ]);
  });

  test("shows the same props for the props interface", () => {
    const names = (query: string) =>
      json(query).props.map((p: { name: string }) => p.name);
    expect(names("ApiProps")).toEqual(names("Api"));
  });

  test("shortens docs, and never drops a prop, to stay within the budget", () => {
    const properties = Array.from({ length: 60 }, (_, i) => ({
      name: `setting${i}`,
      type: string,
      optional: true,
      docs: {
        summary: "word ".repeat(50),
        default: "- a long story ".repeat(9),
      },
    }));
    const large = struct("aws.compute.LargeProps", { properties });
    const page = run(
      ["LargeProps"],
      () =>
        new Library(
          { name: "lib", types: { [large.fqn]: large } } as JsiiAssembly,
          data,
        ),
    ).output;
    expect(page.length).toBeLessThanOrEqual(PAGE_BUDGET);
    properties.forEach(({ name }) => expect(page).toContain(`- ${name}?:`));
  });
});

describe("--prop", () => {
  test("shows the full docs and the type of a prop", () => {
    const { code, output } = api("Api", "--prop", "mode");
    expect(code).toBe(0);
    expect(output).toContain("`mode?: Mode` (optional)");
    expect(output).toContain("Default: Mode.FAST");
    expect(output).toContain("More about modes.");
    expect(output).toContain("## aws.compute.Mode (enum)\n- FAST - Quick.");
    expect(api("ApiProps", "--prop=cors").output).toContain(
      "- origins: string[] - Allowed origins.",
    );
  });

  test("shows a method", () => {
    expect(api("Api", "--prop", "addRoute").output).toContain(
      "`addRoute(route: string, ...verbs: string[]): void`",
    );
  });

  test("lists the props when the name is unknown", () => {
    const { code, output } = api("Api", "--prop", "nope");
    expect(code).toBe(1);
    expect(output).toContain(
      'has no prop "nope". It has: apiName, tags, mode, cors, region',
    );
  });
});

describe("search", () => {
  test.each(["api gateway", "apigateway", "API-Gateway"])(
    "finds the constructs of the service %s",
    (text) => {
      const { code, output } = api("search", text);
      expect(code).toBe(0);
      expect(output.split("\n")[0]).toBe(
        "aws.compute.Api - An HTTP front door.",
      );
    },
  );

  test("accepts unquoted words and searches summaries", () => {
    expect(api("search", "holds", "messages").output).toBe(
      "aws.notify.Queue - Holds messages.\n",
    );
  });

  test("prints at most 25 lines", () => {
    const types = Array.from({ length: 40 }, (_, i) =>
      type(`aws.compute.Thing${i}`, "class"),
    );
    const { output } = run(
      ["search", "thing"],
      () =>
        new Library(
          {
            name: "lib",
            types: Object.fromEntries(types.map((t) => [t.fqn, t])),
          } as JsiiAssembly,
          data,
        ),
    );
    expect(output.trimEnd().split("\n")).toHaveLength(25);
    expect(output).toContain("(16 more;");
  });

  test("names the services when nothing matches", () => {
    const { code, output } = api("search", "zzz");
    expect(code).toBe(1);
    expect(output).toContain("API Gateway, Batch Jobs, CDN, SQS");
  });
});

describe("list", () => {
  test("shows the namespaces", () => {
    const { code, output } = api("list");
    expect(code).toBe(0);
    expect(output).toContain("aws.compute - functions and APIs");
    expect(output).toContain("aws.notify - SQS");
  });

  test.each(["aws.sqs", "sqs", "SQS"])("shows the types of %s", (query) => {
    expect(api("list", query).output).toBe(
      "# aws.sqs\naws.notify.Queue - Holds messages.\n\nPlus 1 props interfaces; look one up by name.\n",
    );
  });

  test("accepts a namespace in place of a type name", () => {
    expect(api("aws.compute").output).toBe(api("list", "aws.compute").output);
  });

  test("rejects unknown names", () => {
    expect(api("list", "nope").code).toBe(1);
  });
});

describe("usage", () => {
  const never = () => {
    throw new Error("must not load the assembly");
  };

  test("prints a short help", () => {
    expect(run(["--help"], never)).toEqual({ code: 0, output: HELP });
    expect(HELP.trimEnd().split("\n").length).toBeLessThan(25);
  });

  test.each([
    [[]],
    [["Api", "extra"]],
    [["Api", "--prop"]],
    [["Api", "--nope"]],
    [["search"]],
    [["list", "--prop", "x"]],
  ])("rejects %j", (argv) => {
    expect(run(argv, never).code).toBe(2);
    expect(JSON.parse(run([...argv, "--json"], never).output).error).toBe(
      "usage",
    );
  });
});

test("reads plain and compressed assemblies", () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "api-cli-"));
  const file = path.join(directory, ".jsii");
  try {
    fs.writeFileSync(file, JSON.stringify(assembly));
    expect(readAssembly(directory).name).toBe("lib");
    fs.writeFileSync(
      file,
      JSON.stringify({
        schema: "jsii/file-redirect",
        compression: "gzip",
        filename: ".jsii.gz",
      }),
    );
    fs.writeFileSync(`${file}.gz`, gzipSync(JSON.stringify(assembly)));
    expect(readAssembly(directory).name).toBe("lib");
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
