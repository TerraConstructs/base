import {
  cdk,
  javascript,
  ReleasableCommits,
  TaskShell,
  TextFile,
} from "projen";
import {
  AwsProviderStructBuilder,
  CfncompatProviderStructBuilder,
  LambdaFunctionVpcConfigStructBuilder,
  S3BucketWebsiteConfigurationConfigStructBuilder,
  S3BucketCorsConfigurationConfigStructBuilder,
  S3BucketLifecycleConfigurationRuleStructBuilder,
  PolicyDocumentStatementStructBuilder,
  PolicyDocumentConfigStructBuilder,
  LbListenerConfigStructBuilder,
  LbTargetGroupAttachmentConfigStructBuilder,
} from "./projenrc";
import {
  addEmulatorPullRequestJob,
  addEmulatorWorkflow,
  pinGitHubActions,
  postBuildSteps,
  tuneBuildWorkflow,
  tuneUpgradeWorkflow,
  workflowBootstrapSteps,
} from "./projenrc/github-workflows";

// cdktn 0.25 (cdktn-cli engines) requires Node >=22.23.4, the patched line from
// the 2026-10-21 Node.js security release (CVE-2026-111497 Brotli,
// CVE-2026-106069 / CVE-2026-106072 tls).
const nodeVersion = ">=22.23.4";
const pnpmVersion = "11.5.0";
// Node 24 patched line from the 2026-10-21 Node.js security release.
const workflowNodeVersion = "24.22.1";

// Number of parallel shards the jest suite is split across in the PR build.
const testShardCount = 5;

// The only suite that needs a live docker daemon.
const dockerTestPath = "test/aws/compute/function-nodejs/docker.test.ts";

// Keep the name in sync with API_COMMAND in projenrc/agent-docs/llms-txt.ts.
const apiCommand = "terraconstructs-api";

const project = new cdk.JsiiProject({
  name: "terraconstructs",
  npmAccess: javascript.NpmAccess.PUBLIC,
  author: "Vincent De Smet",
  authorAddress: "vincent.drl@gmail.com",
  bin: { [apiCommand]: "lib/api-cli/main.js" },
  repositoryUrl: "https://github.com/TerraConstructs/base",
  keywords: ["terraconstructs"],
  defaultReleaseBranch: "main",
  typescriptVersion: "~6.0",
  jsiiVersion: "~6.0",
  projenVersion: "^0.104.17",
  packageManager: javascript.NodePackageManager.PNPM,
  pnpmVersion,
  pnpmOptions: {
    workspaceYamlOptions: {
      nodeLinker: javascript.PnpmWorkspaceYamlSchemaNodeLinker.HOISTED,
      // pnpm 11 waits 24h (minimumReleaseAge) before installing a freshly
      // published version. cdktn and the @cdktn/* providers are first-party
      // packages published from CI we control and already trusted as
      // peerDependencies; every cdktn release ships its provider majors the
      // same day, so this exclusion lets us adopt them on day one. The gate
      // stays on for everything else, i.e. the long tail of transitive
      // devDependencies where the Dependabot alerts come from.
      minimumReleaseAgeExclude: ["cdktn", "cdktn-cli", "@cdktn/*"],
    },
  },
  projenrcTs: true,
  prettier: true,
  eslint: true,
  tsconfig: {
    compilerOptions: {
      // jsii strict tsconfig validation requires es2022
      target: "ES2022",
      lib: ["es2022"],
      isolatedModules: true,
    },
  },

  // release config
  release: true,
  releaseToNpm: true,
  npmTrustedPublishing: true,
  // Only release when there are feat: or fix: commits (not chore:, ci:, etc.)
  // Default is everyCommit() which triggers releases even for chore commits
  releasableCommits: ReleasableCommits.featuresAndFixes(),
  // disable auto generation of API reference for now
  docgen: false,

  // cdktn construct lib config
  peerDeps: [
    "cdktn@^0.25.1",
    "@cdktn/provider-aws@^26.0.0",
    "@cdktn/provider-time@^15.0.0",
    "@cdktn/provider-archive@^15.0.0",
    "@cdktn/provider-cfncompat@^2.0.0",
    "@cdktn/provider-tls@^15.0.0",
    "@cdktn/provider-cloudinit@^15.0.0",
    "@cdktn/provider-docker@^17.0.0",
    "constructs@^10.7.2",
    "@aws-cdk/cloud-assembly-schema@^55.0.0",
    "@aws-cdk/region-info@^2.278.0",
    // src/bundling.ts re-exports DockerBundler and BundlingFileAccess, so
    // this package's types are base's public API: jsii (JSII5) needs it as a
    // peer, so consumers share one copy with base. 0.2.1 is the first
    // release whose DockerBundler takes `volumes` and `volumesFrom`.
    "@cdktn/bundler-docker@^0.2.1",
  ],
  // src/bundling.ts's public API also references these packages' types, so
  // jsii requires them declared as a real "dependency" (not devDependency).
  //
  // @cdktn/bundler-dereference is used internally only (no type of it is in
  // base's public API), so it stays a plain dependency.
  deps: ["@cdktn/bundler-local@^0.1.0", "@cdktn/bundler-dereference@^0.1.0"],
  devDeps: [
    "cdktn@0.25.1",
    "@cdktn/provider-aws@26.0.0",
    "@cdktn/provider-time@15.0.0",
    "@cdktn/provider-archive@15.0.0",
    "@cdktn/provider-cfncompat@2.0.0",
    "@cdktn/provider-tls@15.0.0",
    "@cdktn/provider-cloudinit@15.0.0",
    "@cdktn/provider-docker@17.0.0",
    "constructs@10.7.0",
    "@aws-cdk/cloud-assembly-schema@55.0.0",
    "@aws-cdk/region-info@^2.278.0",
    "@cdktn/bundler-docker@0.2.1",
    "@jsii/spec@^1.102.0",
    "@mrgrain/jsii-struct-builder",
    "@types/mime-types",
    "fast-check@^3.23.2",
    "delay@^5.0.0",
    // TODO: replace eslint/prettier headacheswith biome
    // pinned due to https://prettier.io/blog/2025/11/27/3.7.0
    "prettier@3.3.3", // Exact pin, no caret
    "eslint-plugin-prettier@5.2.1", // Match version from before upgrade
  ],
  bundledDeps: [
    "mime-types",
    "change-case@^5.4.4",
    "@balena/dockerignore@^1.0.2",
    "ignore@^7.0.6",
    "minimatch@^10.2.6",
  ],

  workflowNodeVersion,
  workflowBootstrapSteps,
  postBuildSteps,

  jestOptions: {
    jestConfig: {
      setupFilesAfterEnv: ["<rootDir>/setup.js"],
      // Jest is resource greedy so this shouldn't be more than 50%
      maxWorkers: "50%",
      testEnvironment: "node",
      // change-case v5 is ESM-only; transform it to CJS for jest.
      transformIgnorePatterns: ["/node_modules/(?!change-case)"],
      transform: {
        // Override projen's default ts-only transform to also handle .js
        // files (needed for ESM-only bundled deps like change-case v5).
        "^.+\\.[t]sx?$": new javascript.Transform("ts-jest", {
          tsconfig: "test/tsconfig.json",
        }),
        "^.+\\.jsx?$": new javascript.Transform("ts-jest", {
          tsconfig: "test/tsconfig.json",
          useESM: false,
        }),
      },
    },
  },

  licensed: true,
  license: "Apache-2.0",
  pullRequestTemplateContents: [
    "By submitting this pull request, I confirm that my contribution is made under the terms of the Apache 2.0 license.",
  ],

  // disable autoMerge for now
  autoMerge: false,

  // Exclude pinned packages from automatic upgrades
  // prettier 3.7+ has breaking formatting changes: https://prettier.io/blog/2025/11/27/3.7.0
  depsUpgradeOptions: {
    exclude: ["prettier", "eslint-plugin-prettier"],
  },
});

// projen >=0.104 owns pnpm-workspace.yaml (PnpmWorkspaceYaml). pnpm 11 reads
// `allowBuilds` (not in projen's schema yet) and `nodeLinker` from it.
javascript.PnpmWorkspaceYaml.of(project)?.file.addOverride("allowBuilds", {
  "unrs-resolver": true,
});
pinGitHubActions(project);

// NOTE: `base` is a public repo, so the standard `ubuntu-latest` runner is
// already 4 vCPU / 16GB — identical hardware to the `custom-linux-l` larger
// runner, which is billed even for public repos. The override bought nothing.
// If release ever needs to be faster, `custom-linux-xl` (8 vCPU / 32GB) is the
// size worth paying for.
tuneBuildWorkflow(project, {
  pnpmVersion,
  workflowNodeVersion,
  testShardCount,
  dockerTestPath,
});
tuneUpgradeWorkflow(project);
// Nightly runs every service sequentially; pull requests run one service per
// parallel job.
const emulatorOptions = {
  pnpmVersion,
  workflowNodeVersion,
  cron: "0 3 * * *",
  timeoutMinutes: 300,
  pullRequestTimeoutMinutes: 45,
  repository: "TerraConstructs/base",
};
addEmulatorWorkflow(project, emulatorOptions);
addEmulatorPullRequestJob(project, emulatorOptions);
project.prettier?.addIgnorePattern("*.generated.ts");
project.eslint?.addRules({
  curly: "off",
});

project.gitignore.exclude(".env");
// asset-staging synth by-product (src/asset-staging.ts TERRACONSTRUCTS_STAGING_DIRECTORY)
project.gitignore.exclude("tcons-staging/");

// exclude the integration tests from the npm package
project.addPackageIgnore("/integ/");
project.tsconfigDev?.addInclude("integ/**/*.ts");

// Keep dev tooling and build by-products out of the published tarball.
//
// NOTE: gitignore.exclude() only writes .gitignore. Because package.json has no
// `files` allowlist, npm ships everything that .npmignore does not deny — so a
// gitignored path is hidden from git review while still being published. Every
// entry here needs its own addPackageIgnore() call; `tcons-staging/` above is
// exactly how this was missed (published in 0.2.12).
[
  // asset-staging synth by-product, regenerated by the test run that
  // `projen build` performs immediately before `projen package`
  "/tcons-staging/",
  // Go module for the terratest integ suite; no jsii Go target is configured,
  // and jsii-pacmak generates its own go.mod when one is
  "/go.mod",
  "/go.sum",
  // local tooling / editor config
  "/.envrc",
  "/.mise.toml",
  "/.nvmrc",
  "/.terraform-version",
  "/.terraform.d/",
  "/CLAUDE.md",
  "/pnpm-workspace.yaml",
  // jest bootstrap (jestConfig.setupFilesAfterEach), dev-only
  "/setup.js",
].forEach((pattern) => project.addPackageIgnore(pattern));

// Documentation for coding agents, shipped inside the npm tarball. llms.txt is
// generated from the compiled jsii assembly, so it is never committed.
project.gitignore.exclude("/llms.txt");
project.npmignore?.include("/llms.txt", "/docs/", "/docs/**");
const llmsTxtTask = project.addTask("docs:llms", {
  description: "Generate llms.txt from the compiled jsii assembly",
  exec: "ts-node --project projenrc/tsconfig.json projenrc/agent-docs/generate-llms-txt.ts",
});
project.postCompileTask.spawn(llmsTxtTask);
// The `terraconstructs-api` command (src/api-cli) reads the shipped .jsii and
// this file. No public module exports src/api-cli, so jsii compiles it without
// adding it to the assembly.
const lookupDataTask = project.addTask("docs:lookup-data", {
  description: "Generate the data file of the terraconstructs-api command",
  exec: "ts-node --project projenrc/tsconfig.json projenrc/agent-docs/generate-lookup-data.ts",
});
project.postCompileTask.spawn(lookupDataTask);
// .npmignore is a denylist, so only the packed tarball proves what is shipped.
project.tasks
  .tryFind("package:js")
  ?.exec(
    "ts-node --project projenrc/tsconfig.json projenrc/agent-docs/check-tarball.ts",
  );
// The skeleton is embedded in llms.txt, so it imports the package by name.
project
  .tryFindObjectFile("projenrc/tsconfig.json")
  ?.addOverride("compilerOptions.paths", { terraconstructs: ["../src"] });
project.eslint?.addOverride({
  files: ["projenrc/agent-docs/skeleton.ts"],
  rules: { "import/no-unresolved": "off" },
});

// Temp disable coverage for faster test runs.
// SKIP_JEST lets the PR build job run `projen build` for compile/lint/package
// only, while jest runs in parallel shards (see jobs.test in build.yml).
// `projen test` locally, and the release workflow, still run the full suite.
project.testTask.updateStep(0, {
  exec: "jest --passWithNoTests --updateSnapshot --coverage=false",
  receiveArgs: true,
  condition: 'node -e "if (process.env.SKIP_JEST) process.exit(1)"',
});

project.package.addField("packageManager", `pnpm@${pnpmVersion}`); // silence COREPACK_ENABLE_AUTO_PIN warning
project.package.addEngine("node", nodeVersion);

new TextFile(project, ".nvmrc", {
  lines: [workflowNodeVersion],
});

// required to support bundled dependencies
// https://github.com/pnpm/pnpm/issues/844#issuecomment-1120104431
project.npmrc?.addConfig("node-linker", "hoisted");

new AwsProviderStructBuilder(project);
new CfncompatProviderStructBuilder(project);
new PolicyDocumentStatementStructBuilder(project);
new PolicyDocumentConfigStructBuilder(project);
new LambdaFunctionVpcConfigStructBuilder(project);
new S3BucketWebsiteConfigurationConfigStructBuilder(project);
new S3BucketCorsConfigurationConfigStructBuilder(project);
new S3BucketLifecycleConfigurationRuleStructBuilder(project);
new LbListenerConfigStructBuilder(project);
new LbTargetGroupAttachmentConfigStructBuilder(project);

// Copy non-TypeScript resource files (.vtl templates, .py Lambda handlers, Dockerfiles, and the
// vendored pre-transpiled .js custom resource handlers under src/aws/custom-resource-handlers) to
// lib/ after compilation. The -o alternatives must be grouped, or -type f/-exec bind to the last one only.
project.compileTask.exec(
  'find src -type f \\( -name "*.vtl" -or -name "*.py" -or -name "Dockerfile" -or \\( -path "src/aws/custom-resource-handlers/*" -name "*.js" \\) \\) -exec sh -c \'mkdir -p "lib/$(dirname "${1#src/}")" && cp "$1" "lib/${1#src/}"\' _ {} \\;',
  // projen >=0.104 defaults to its built-in cross-platform shell, which does
  // not pass find's escaped `\;` terminator through; run this one via /bin/sh.
  { shell: TaskShell.system() },
);

project.synth();
