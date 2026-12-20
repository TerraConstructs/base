import { spawnSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

const REPO_ROOT = path.join(__dirname, "..");

// Scratch copies must outlive the constructor (cdktn stages them at synth),
// so whether they are reclaimed is only visible once the synthesizing
// process exits: run the app in a child with its own temp directory.
function leftoverScratch(appCode: string): string[] {
  const workspace = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "scratch-cleanup-")),
  );
  const tmp = path.join(workspace, "tmp");
  fs.mkdirSync(tmp);
  try {
    const script = `
      const path = require("path");
      const { App, Testing } = require("cdktn");
      const { AwsStack } = require("./src/aws/aws-stack");
      const app = Testing.stubVersion(
        new App({ outdir: ${JSON.stringify(path.join(workspace, "out"))} }),
      );
      const stack = new AwsStack(app, "stack");
      ${appCode}
      app.synth();
    `;
    const proc = spawnSync(
      process.execPath,
      ["-r", "ts-node/register/transpile-only", "-e", script],
      {
        cwd: REPO_ROOT,
        env: { ...process.env, TMPDIR: tmp, NODE_OPTIONS: "" },
        encoding: "utf-8",
      },
    );
    if (proc.status !== 0) {
      throw new Error(`app failed: ${proc.stderr}`);
    }
    return fs.readdirSync(tmp);
  } finally {
    fs.rmSync(workspace, { recursive: true, force: true });
  }
}

describe("scratch directories are removed once the app has synthesized", () => {
  test("DockerImageAsset build context copy", () => {
    const leftover = leftoverScratch(`
      const { DockerImageAsset } = require("./src/aws/storage/assets/image-asset");
      new DockerImageAsset(stack, "Image", {
        directory: ${JSON.stringify(
          path.join(__dirname, "aws", "storage", "assets", "demo-image"),
        )},
      });
    `);

    expect(leftover.filter((e) => e.startsWith("tcons-dockerignore-"))).toEqual(
      [],
    );
  }, 120_000);

  test("CustomResourceProvider handler copy", () => {
    const leftover = leftoverScratch(`
      const { CustomResourceProvider, CustomResourceProviderRuntime } = require("./src/aws");
      CustomResourceProvider.getOrCreate(stack, "Custom:MyResourceType", {
        codeDirectory: ${JSON.stringify(
          path.join(
            __dirname,
            "aws",
            "custom-resource-provider",
            "mock-provider",
          ),
        )},
        runtime: CustomResourceProviderRuntime.NODEJS_20_X,
      });
    `);

    expect(leftover.filter((e) => e.startsWith("cdk-custom-resource"))).toEqual(
      [],
    );
  }, 120_000);
});
