import { execFileSync, spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { LOOKUP_DATA_FILE, readAssembly } from "../../src/api-cli/assembly";

const root = path.resolve(__dirname, "..", "..");
const manifest = JSON.parse(
  fs.readFileSync(path.join(root, "package.json"), "utf-8"),
);
// Jest shards run without a prior compile, and the package needs its output.
const isBuilt = [".jsii", LOOKUP_DATA_FILE, "lib/api-cli/main.js"].every(
  (file) => fs.existsSync(path.join(root, file)),
);

(isBuilt ? describe : describe.skip)("the installed package", () => {
  let directory: string;
  let project: string;

  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "api-cli-e2e-"));
    project = path.join(directory, "project");
    fs.mkdirSync(project);
    execFileSync("pnpm", ["pack", "--pack-destination", directory], {
      cwd: root,
      stdio: "pipe",
    });
    const tarball = fs.readdirSync(directory).find((f) => f.endsWith(".tgz"))!;

    // Stubs keep the install offline. The command must run without them.
    const overrides: Record<string, string> = {};
    for (const name of Object.keys(manifest.dependencies)) {
      if (!manifest.bundledDependencies.includes(name)) {
        const stub = path.join(directory, "stubs", name);
        fs.mkdirSync(stub, { recursive: true });
        fs.writeFileSync(
          path.join(stub, "package.json"),
          JSON.stringify({ name, version: "0.0.0" }),
        );
        overrides[name] = `file:${stub}`;
      }
    }
    fs.writeFileSync(
      path.join(project, "package.json"),
      JSON.stringify({
        name: "consumer",
        version: "0.0.0",
        private: true,
        dependencies: { [manifest.name]: `file:../${tarball}` },
        overrides,
      }),
    );
    // Without peers: they would have to come from a registry.
    npm("install", "--offline", "--legacy-peer-deps", "--ignore-scripts");
  }, 300_000);

  afterAll(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function npm(...args: string[]) {
    execFileSync("npm", [...args, "--no-audit", "--no-fund"], {
      cwd: project,
      env: {
        ...process.env,
        npm_config_cache: path.join(directory, "npm-cache"),
      },
      stdio: "pipe",
    });
  }

  function npx(...args: string[]) {
    return spawnSync("npx", ["--offline", ...args], {
      cwd: project,
      encoding: "utf-8",
      env: {
        ...process.env,
        npm_config_cache: path.join(directory, "npm-cache"),
      },
    });
  }

  test("looks up a construct", () => {
    const { status, stdout } = npx("terraconstructs-api", "RestApi");
    expect(status).toBe(0);
    expect(stdout).toContain("# terraconstructs.aws.compute.RestApi");
    expect(stdout).toContain("- restApiName?: string");
    // Declared by a base interface of cdktn.
    expect(stdout).toContain("dependsOn");
    expect(stdout.length).toBeLessThan(4100);
  }, 60_000);

  test("searches by service", () => {
    const { status, stdout } = npx(
      "terraconstructs-api",
      "search",
      "api gateway",
    );
    expect(status).toBe(0);
    expect(stdout).toContain("aws.compute.RestApi - ");
  }, 60_000);

  test("reports unknown names through the exit code", () => {
    expect(npx("terraconstructs-api", "NoSuchThing").status).toBe(1);
  }, 60_000);

  test("does not add the command to the public API", () => {
    const files = Object.values(readAssembly(root).types ?? {}).map(
      (type) => type.locationInModule?.filename,
    );
    expect(files.filter((file) => file?.includes("api-cli"))).toEqual([]);
  });
});
