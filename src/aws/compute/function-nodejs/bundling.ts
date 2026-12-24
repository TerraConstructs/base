// https://github.com/aws/aws-cdk/blob/v2.186.0/packages/aws-cdk-lib/aws-lambda-nodejs/lib/bundling.ts

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { BUNDLING_INPUT_DIR, BUNDLING_OUTPUT_DIR } from "@cdktn/bundler-docker";
import { Annotations, AssetHashType, BundlerKey, BundleResult } from "cdktn";
import { IConstruct } from "constructs";
import { Architecture, AssetCode, Code, Runtime } from "..";
import { PackageInstallation } from "./package-installation";
import { LockFile, PackageManager } from "./package-manager";
import { BundlingOptions, OutputFormat, SourceMapMode } from "./types";
import {
  exec,
  extractDependencies,
  findUp,
  getTsconfigCompilerOptions,
  isSdkV2Runtime,
} from "./util";
import {
  BundlingFileAccess,
  DockerBundler,
  DockerImage,
} from "../../../bundling";
import type {
  DockerVolume,
  IAssetBundler,
  BundleOptions,
} from "../../../bundling";

/**
 * TERRACONSTRUCTS DEVIATION: bundling runs outside the project, so pnpm cannot
 * find the project's `packageManager` by walking up. Every nested install path
 * must forward it (https://github.com/TerraConstructs/base/issues/199).
 *
 * Returns the `packageManager` declared next to the lock file, for pnpm only.
 * Yarn Berry would also need the project's `.yarnrc.yml`: without it, it falls
 * back to Plug'n'Play and the asset ships without `node_modules`.
 */
function forwardedPackageManager(depsLockFilePath: string): string | undefined {
  if (path.basename(depsLockFilePath) !== LockFile.PNPM) {
    return undefined;
  }
  try {
    const { packageManager } = JSON.parse(
      fs.readFileSync(
        path.join(path.dirname(depsLockFilePath), "package.json"),
        "utf8",
      ),
    );
    // Corepack refuses to run pnpm under another tool's `packageManager`.
    return typeof packageManager === "string" &&
      packageManager.startsWith("pnpm@")
      ? packageManager
      : undefined;
  } catch {
    return undefined;
  }
}

const ESBUILD_MAJOR_VERSION = "0";
const ESBUILD_DEFAULT_VERSION = "0.21";

/**
 * Bundling properties
 */
export interface BundlingProps extends BundlingOptions {
  /**
   * Path to lock file
   */
  readonly depsLockFilePath: string;

  /**
   * Entry file
   */
  readonly entry: string;

  /**
   * The runtime of the lambda function
   */
  readonly runtime: Runtime;

  /**
   * The system architecture of the lambda function
   */
  readonly architecture: Architecture;

  /**
   * Path to project root
   */
  readonly projectRoot: string;

  /**
   * Run compilation using `tsc` before bundling
   */
  readonly preCompilation?: boolean;

  /**
   * Which option to use to copy the source files to the docker container and output files back
   * @default - BundlingFileAccess.BIND_MOUNT
   */
  readonly bundlingFileAccess?: BundlingFileAccess;
}

/**
 * Local (host-process) fallback for esbuild bundling, tried before falling
 * back to the Docker-based bundler.
 */
interface ILocalBundling {
  tryBundle(outputDir: string): boolean;
}

/**
 * Bundling with esbuild
 */
export class Bundling implements IAssetBundler {
  /**
   * esbuild bundled Lambda asset code
   */
  public static bundle(scope: IConstruct, options: BundlingProps): AssetCode {
    return Code.fromAsset(options.projectRoot, {
      assetHash: options.assetHash,
      assetHashType: options.assetHash
        ? AssetHashType.CUSTOM
        : AssetHashType.OUTPUT,
      bundler: new Bundling(scope, options),
    });
  }

  public static clearEsbuildInstallationCache(): void {
    this.esbuildInstallation = undefined;
  }

  public static clearTscInstallationCache(): void {
    this.tscInstallation = undefined;
  }

  private static esbuildInstallation?: PackageInstallation;
  private static tscInstallation?: PackageInstallation;

  public readonly bundlerKey: string;

  // Docker bundling options
  private readonly image: DockerImage;
  private readonly entrypoint?: string[];
  private readonly command: string[];
  private readonly volumes?: DockerVolume[];
  private readonly volumesFrom?: string[];
  private readonly environment?: { [key: string]: string };
  private readonly workingDirectory: string;
  private readonly user?: string;
  private readonly securityOpt?: string;
  private readonly network?: string;
  private readonly local?: ILocalBundling;
  private readonly bundlingFileAccess?: BundlingFileAccess;

  private readonly projectRoot: string;
  private readonly relativeEntryPath: string;
  private readonly relativeTsconfigPath?: string;
  private readonly relativeDepsLockFilePath: string;
  private readonly externals: string[];
  private readonly packageManager: PackageManager;

  constructor(
    scope: IConstruct,
    private readonly props: BundlingProps,
  ) {
    this.packageManager = PackageManager.fromLockFile(
      props.depsLockFilePath,
      props.logLevel,
    );

    Bundling.esbuildInstallation =
      Bundling.esbuildInstallation ?? PackageInstallation.detect("esbuild");
    Bundling.tscInstallation =
      Bundling.tscInstallation ?? PackageInstallation.detect("typescript");

    this.projectRoot = props.projectRoot;
    this.relativeEntryPath = path.relative(
      this.projectRoot,
      path.resolve(props.entry),
    );
    this.relativeDepsLockFilePath = path.relative(
      this.projectRoot,
      path.resolve(props.depsLockFilePath),
    );

    if (this.relativeDepsLockFilePath.includes("..")) {
      throw new Error(
        `Expected depsLockFilePath: ${props.depsLockFilePath} to be under projectRoot: ${this.projectRoot} (${this.relativeDepsLockFilePath})`,
      );
    }

    if (props.tsconfig) {
      this.relativeTsconfigPath = path.relative(
        this.projectRoot,
        path.resolve(props.tsconfig),
      );
    }

    if (props.preCompilation && !/\.tsx?$/.test(props.entry)) {
      throw new Error("preCompilation can only be used with typescript files");
    }

    if (props.format === OutputFormat.ESM && !isEsmRuntime(props.runtime)) {
      throw new Error(
        `ECMAScript module output format is not supported by the ${props.runtime.name} runtime`,
      );
    }

    /**
     * For Lambda runtime that uses AWS SDK v3, we need to remove both `aws-sdk/*` modules
     * and `smithy/*` modules to prevent version mismatches.
     *
     * Issue reference: https://github.com/aws/aws-cdk/issues/31610#issuecomment-2389983347
     */
    const sdkV3Externals = ["@aws-sdk/*", "@smithy/*"];
    // Modules to externalize when using a constant known version of the runtime.
    // Mark aws-sdk as external by default (available in the runtime)
    const isV2Runtime = isSdkV2Runtime(props.runtime);
    const versionedExternals = isV2Runtime ? ["aws-sdk"] : sdkV3Externals;
    // Don't automatically externalize any dependencies when using a `latest` runtime which may
    // update versions in the future.
    // Don't automatically externalize aws sdk if `bundleAwsSDK` is true so it can be
    // include in the bundle asset
    const defaultExternals =
      props.runtime?.isVariable || props.bundleAwsSDK ? [] : versionedExternals;

    const externals = props.externalModules ?? defaultExternals;

    // warn users if they are using a runtime that does not support sdk v2
    // and the sdk is not explicitly bundled
    if (externals.length && isV2Runtime) {
      // "aws-cdk-lib/aws-lambda-nodejs:runtimeUpdateSdkV2Breakage",
      Annotations.of(scope).addWarning(
        "Be aware that the NodeJS runtime of Node 16 will be deprecated by Lambda on June 12, 2024. Lambda runtimes Node 18 and higher include SDKv3 and not SDKv2. Updating your Lambda runtime will require bundling the SDK, or updating all SDK calls in your handler code to use SDKv3 (which is not a trivial update). Please account for this added complexity and update as soon as possible.",
      );
    }

    // Warn users if they are trying to rely on global versions of the SDK that aren't available in
    // their environment.
    if (
      isV2Runtime &&
      externals.some((pkgName) => pkgName.startsWith("@aws-sdk/"))
    ) {
      // "@aws-cdk/aws-lambda-nodejs:sdkV3NotInRuntime",
      Annotations.of(scope).addWarning(
        "If you are relying on AWS SDK v3 to be present in the Lambda environment already, please explicitly configure a NodeJS runtime of Node 18 or higher.",
      );
    } else if (!isV2Runtime && externals.includes("aws-sdk")) {
      // "@aws-cdk/aws-lambda-nodejs:sdkV2NotInRuntime",
      Annotations.of(scope).addWarning(
        "If you are relying on AWS SDK v2 to be present in the Lambda environment already, please explicitly configure a NodeJS runtime of Node 16 or lower.",
      );
    }

    // Warn users if they are using a runtime that may change and are excluding any dependencies from
    // bundling.
    if (externals.length && props.runtime?.isVariable) {
      // "@aws-cdk/aws-lambda-nodejs:variableRuntimeExternals",
      Annotations.of(scope).addWarning(
        "When using NODEJS_LATEST the runtime version may change as new runtimes are released, this may affect the availability of packages shipped with the environment. Ensure that any external dependencies are available through layers or specify a specific runtime version.",
      );
    }

    this.externals = [
      ...externals,
      ...(props.nodeModules ?? []), // Mark the modules that we are going to install as externals also
    ];

    // Docker bundling
    const shouldBuildImage =
      props.forceDockerBundling || !Bundling.esbuildInstallation;
    this.image = shouldBuildImage
      ? (props.dockerImage ??
        DockerImage.fromBuild(path.join(__dirname), {
          buildArgs: {
            ...(props.buildArgs ?? {}),
            // If runtime isn't passed use regional default, lowest common denominator is node18
            IMAGE: props.runtime.bundlingImage.image,
            ESBUILD_VERSION: props.esbuildVersion ?? ESBUILD_DEFAULT_VERSION,
          },
          platform: props.architecture.dockerPlatform,
        }))
      : DockerImage.fromRegistry("dummy"); // Do not build if we don't need to

    const bundlingCommand = this.createBundlingCommand({
      inputDir: BUNDLING_INPUT_DIR,
      outputDir: BUNDLING_OUTPUT_DIR,
      esbuildRunner: "esbuild", // esbuild is installed globally in the docker image
      tscRunner: "tsc", // tsc is installed globally in the docker image
      osPlatform: "linux", // linux docker image
    });
    this.command = props.command ?? ["bash", "-c", bundlingCommand];
    this.environment = props.environment;
    // Bundling sets the working directory to BUNDLING_INPUT_DIR
    // and we want to force npx to use the globally installed esbuild.
    this.workingDirectory = props.workingDirectory ?? "/";
    this.entrypoint = props.entrypoint;
    this.volumes = props.volumes;
    this.volumesFrom = props.volumesFrom;
    this.user = props.user;
    this.securityOpt = props.securityOpt;
    this.network = props.network;
    this.bundlingFileAccess = props.bundlingFileAccess;

    // Local bundling
    if (!props.forceDockerBundling) {
      // only if Docker is not forced
      this.local = this.getLocalBundlingProvider();
    }

    let key = BundlerKey.of(
      "nodejs-esbuild",
      this.image.image,
      ...this.command,
    );
    // Mounts can change what the build sees, so they split the per-App build
    // cache. Only added when set, so existing keys stay unchanged.
    if (this.volumes?.length) {
      key = key.add(
        `volumes=${JSON.stringify(this.volumes.map((v) => [v.hostPath, v.containerPath]))}`,
      );
    }
    if (this.volumesFrom?.length) {
      key = key.add(`volumesFrom=${JSON.stringify(this.volumesFrom)}`);
    }
    this.bundlerKey = key.withEnv(this.environment ?? {}).toString();
  }

  public bundle(options: BundleOptions): BundleResult {
    if (this.local?.tryBundle(options.outputDir)) {
      return BundleResult.directory(options.outputDir);
    }

    // BIND_MOUNT runs the image directly rather than through `DockerBundler`,
    // which mounts `/asset-input` read-only: `preCompilation` and command
    // hooks may write next to the sources, as they can upstream.
    if (this.bundlingFileAccess === BundlingFileAccess.VOLUME_COPY) {
      const dockerBundler = new DockerBundler({
        image: this.image.image,
        command: this.command,
        entrypoint: this.entrypoint,
        environment: this.environment,
        workingDirectory: this.workingDirectory,
        user: this.user,
        network: this.network,
        securityOpt: this.securityOpt,
        // `consistency` has no `--mount` equivalent in DockerBundler.
        volumes: this.volumes?.map(({ hostPath, containerPath }) => ({
          hostPath,
          containerPath,
        })),
        volumesFrom: this.volumesFrom,
        bundlingFileAccess: BundlingFileAccess.VOLUME_COPY,
      });
      return dockerBundler.bundle(options);
    }

    this.image.run({
      command: this.command,
      entrypoint: this.entrypoint,
      environment: this.environment,
      workingDirectory: this.workingDirectory,
      user:
        this.user ??
        `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      network: this.network,
      securityOpt: this.securityOpt,
      volumes: [
        { hostPath: options.source, containerPath: BUNDLING_INPUT_DIR },
        { hostPath: options.outputDir, containerPath: BUNDLING_OUTPUT_DIR },
        ...(this.volumes ?? []),
      ],
      volumesFrom: this.volumesFrom,
    });
    return BundleResult.directory(options.outputDir);
  }

  private createBundlingCommand(options: BundlingCommandOptions): string {
    const pathJoin = osPathJoin(options.osPlatform);
    let relativeEntryPath = pathJoin(options.inputDir, this.relativeEntryPath);
    let tscCommand = "";

    if (this.props.preCompilation) {
      const tsconfig =
        this.props.tsconfig ??
        findUp("tsconfig.json", path.dirname(this.props.entry));
      if (!tsconfig) {
        throw new Error(
          "Cannot find a `tsconfig.json` but `preCompilation` is set to `true`, please specify it via `tsconfig`",
        );
      }
      const compilerOptions = getTsconfigCompilerOptions(tsconfig);
      tscCommand = `${options.tscRunner} "${relativeEntryPath}" ${compilerOptions}`;
      relativeEntryPath = relativeEntryPath.replace(/\.ts(x?)$/, ".js$1");
    }

    const loaders = Object.entries(this.props.loader ?? {});
    const defines = Object.entries(this.props.define ?? {});

    if (this.props.sourceMap === false && this.props.sourceMapMode) {
      throw new Error("sourceMapMode cannot be used when sourceMap is false");
    }

    const sourceMapEnabled = this.props.sourceMapMode ?? this.props.sourceMap;
    const sourceMapMode = this.props.sourceMapMode ?? SourceMapMode.DEFAULT;
    const sourceMapValue =
      sourceMapMode === SourceMapMode.DEFAULT
        ? ""
        : `=${this.props.sourceMapMode}`;
    const sourcesContent = this.props.sourcesContent ?? true;

    const outFile =
      this.props.format === OutputFormat.ESM ? "index.mjs" : "index.js";
    const esbuildCommand: string[] = [
      options.esbuildRunner,
      "--bundle",
      `"${relativeEntryPath}"`,
      `--target=${this.props.target ?? toTarget(this.props.runtime)}`,
      "--platform=node",
      ...(this.props.format ? [`--format=${this.props.format}`] : []),
      `--outfile="${pathJoin(options.outputDir, outFile)}"`,
      ...(this.props.minify ? ["--minify"] : []),
      ...(sourceMapEnabled ? [`--sourcemap${sourceMapValue}`] : []),
      ...(sourcesContent ? [] : [`--sources-content=${sourcesContent}`]),
      ...this.externals.map((external) => `--external:${external}`),
      ...loaders.map(([ext, name]) => `--loader:${ext}=${name}`),
      ...defines.map(
        ([key, value]) => `--define:${key}=${JSON.stringify(value)}`,
      ),
      ...(this.props.logLevel ? [`--log-level=${this.props.logLevel}`] : []),
      ...(this.props.keepNames ? ["--keep-names"] : []),
      ...(this.relativeTsconfigPath
        ? [
            `--tsconfig="${pathJoin(options.inputDir, this.relativeTsconfigPath)}"`,
          ]
        : []),
      ...(this.props.metafile
        ? [`--metafile="${pathJoin(options.outputDir, "index.meta.json")}"`]
        : []),
      ...(this.props.banner
        ? [`--banner:js=${JSON.stringify(this.props.banner)}`]
        : []),
      ...(this.props.footer
        ? [`--footer:js=${JSON.stringify(this.props.footer)}`]
        : []),
      ...(this.props.mainFields
        ? [`--main-fields=${this.props.mainFields.join(",")}`]
        : []),
      ...(this.props.inject
        ? this.props.inject.map((i) => `--inject:"${i}"`)
        : []),
      ...(this.props.esbuildArgs ? [toCliArgs(this.props.esbuildArgs)] : []),
    ];

    let depsCommand = "";
    if (this.props.nodeModules) {
      // Find 'package.json' closest to entry folder, we are going to extract the
      // modules versions from it.
      const pkgPath = findUp("package.json", path.dirname(this.props.entry));
      if (!pkgPath) {
        throw new Error(
          "Cannot find a `package.json` in this project. Using `nodeModules` requires a `package.json`.",
        );
      }

      // Determine dependencies versions, lock file and installer
      const dependencies = extractDependencies(pkgPath, this.props.nodeModules);
      const osCommand = new OsCommand(options.osPlatform);

      const lockFilePath = pathJoin(
        options.inputDir,
        this.relativeDepsLockFilePath ?? this.packageManager.lockFile,
      );

      const packageManager = forwardedPackageManager(
        this.props.depsLockFilePath,
      );

      const isPnpm = this.packageManager.lockFile === LockFile.PNPM;
      const isBun =
        this.packageManager.lockFile === LockFile.BUN ||
        this.packageManager.lockFile === LockFile.BUN_LOCK;

      // Create dummy package.json, copy lock file if any and then install
      depsCommand = chain([
        isPnpm
          ? osCommand.write(
              pathJoin(options.outputDir, "pnpm-workspace.yaml"),
              "",
            )
          : "", // Ensure node_modules directory is installed locally by creating local 'pnpm-workspace.yaml' file
        osCommand.writeJson(pathJoin(options.outputDir, "package.json"), {
          dependencies,
          ...(packageManager ? { packageManager } : {}),
        }),
        osCommand.copy(
          lockFilePath,
          pathJoin(options.outputDir, this.packageManager.lockFile),
        ),
        osCommand.changeDirectory(options.outputDir),
        this.packageManager.installCommand.join(" "),
        packageManager
          ? osCommand.writeJson(pathJoin(options.outputDir, "package.json"), {
              dependencies,
            })
          : "", // Keep 'packageManager' out of the shipped package.json and asset hash
        isPnpm
          ? osCommand.remove(
              pathJoin(options.outputDir, "node_modules", ".modules.yaml"),
              true,
            )
          : "", // Remove '.modules.yaml' file which changes on each deployment
        isPnpm
          ? osCommand.remove(
              pathJoin(
                options.outputDir,
                "node_modules",
                ".pnpm-workspace-state-v1.json",
              ),
              true,
            )
          : "", // Embeds a timestamp and the output path, so it is not reproducible
        isBun
          ? osCommand.removeDir(
              pathJoin(options.outputDir, "node_modules", ".cache"),
            )
          : "", // Remove node_modules/.cache folder since you can't disable its creation
      ]);
    }

    return chain([
      ...(this.props.commandHooks?.beforeBundling(
        options.inputDir,
        options.outputDir,
      ) ?? []),
      tscCommand,
      esbuildCommand.join(" "),
      ...((this.props.nodeModules &&
        this.props.commandHooks?.beforeInstall(
          options.inputDir,
          options.outputDir,
        )) ??
        []),
      depsCommand,
      ...(this.props.commandHooks?.afterBundling(
        options.inputDir,
        options.outputDir,
      ) ?? []),
    ]);
  }

  private getLocalBundlingProvider(): ILocalBundling {
    const osPlatform = os.platform();
    const createLocalCommand = (
      outputDir: string,
      esbuild: PackageInstallation,
      tsc?: PackageInstallation,
    ) =>
      this.createBundlingCommand({
        inputDir: this.projectRoot,
        outputDir,
        esbuildRunner: esbuild.isLocal
          ? this.packageManager.runBinCommand("esbuild")
          : "esbuild",
        tscRunner:
          tsc &&
          (tsc.isLocal ? this.packageManager.runBinCommand("tsc") : "tsc"),
        osPlatform,
      });
    const environment = this.props.environment ?? {};
    const cwd = this.projectRoot;

    return {
      tryBundle(outputDir: string) {
        if (!Bundling.esbuildInstallation) {
          process.stderr.write(
            "esbuild cannot run locally. Switching to Docker bundling.\n",
          );
          return false;
        }

        if (
          !Bundling.esbuildInstallation.version.startsWith(
            `${ESBUILD_MAJOR_VERSION}.`,
          )
        ) {
          throw new Error(
            `Expected esbuild version ${ESBUILD_MAJOR_VERSION}.x but got ${Bundling.esbuildInstallation.version}`,
          );
        }

        const localCommand = createLocalCommand(
          outputDir,
          Bundling.esbuildInstallation,
          Bundling.tscInstallation,
        );

        exec(
          osPlatform === "win32" ? "cmd" : "bash",
          [osPlatform === "win32" ? "/c" : "-c", localCommand],
          {
            env: { ...process.env, ...environment },
            stdio: [
              // show output
              "ignore", // ignore stdio
              process.stderr, // redirect stdout to stderr
              "inherit", // inherit stderr
            ],
            cwd,
            windowsVerbatimArguments: osPlatform === "win32",
          },
        );

        return true;
      },
    };
  }
}

interface BundlingCommandOptions {
  readonly inputDir: string;
  readonly outputDir: string;
  readonly esbuildRunner: string;
  readonly tscRunner?: string;
  readonly osPlatform: NodeJS.Platform;
}

/**
 * OS agnostic command
 */
class OsCommand {
  constructor(private readonly osPlatform: NodeJS.Platform) {}

  public write(filePath: string, data: string): string {
    if (this.osPlatform === "win32") {
      if (!data) {
        // if `data` is empty, echo a blank line, otherwise the file will contain a `^` character
        return `echo. > "${filePath}"`;
      }
      return `echo ^${data}^ > "${filePath}"`;
    }

    return `echo '${data}' > "${filePath}"`;
  }

  public writeJson(filePath: string, data: any): string {
    const stringifiedData = JSON.stringify(data);
    return this.write(filePath, stringifiedData);
  }

  public copy(src: string, dest: string): string {
    if (this.osPlatform === "win32") {
      return `copy "${src}" "${dest}"`;
    }

    return `cp "${src}" "${dest}"`;
  }

  public changeDirectory(dir: string): string {
    return `cd "${dir}"`;
  }

  public remove(filePath: string, force: boolean = false): string {
    if (this.osPlatform === "win32") {
      return `del "${filePath}"`;
    }

    const opts = force ? ["-f"] : [];
    return `rm ${opts.join(" ")} "${filePath}"`;
  }

  public removeDir(dir: string): string {
    if (this.osPlatform === "win32") {
      return `rmdir /s /q "${dir}"`;
    }

    return `rm -rf "${dir}"`;
  }
}

/**
 * Chain commands
 */
function chain(commands: string[]): string {
  return commands.filter((c) => !!c).join(" && ");
}

/**
 * Platform specific path join
 */
function osPathJoin(platform: NodeJS.Platform) {
  return function (...paths: string[]): string {
    const joined = path.join(...paths);
    // If we are on win32 but need posix style paths
    if (os.platform() === "win32" && platform !== "win32") {
      return joined.replace(/\\/g, "/");
    }
    return joined;
  };
}

/**
 * Converts a runtime to an esbuild node target
 */
function toTarget(runtime: Runtime): string {
  const match = runtime.name.match(/nodejs(\d+)/);

  if (!match) {
    throw new Error("Cannot extract version from runtime.");
  }

  return `node${match[1]}`;
}

function toCliArgs(esbuildArgs: { [key: string]: string | boolean }): string {
  const args = new Array<string>();
  const reSpecifiedKeys = [
    "--alias",
    "--drop",
    "--pure",
    "--log-override",
    "--out-extension",
  ];

  for (const [key, value] of Object.entries(esbuildArgs)) {
    if (value === true || value === "") {
      args.push(key);
    } else if (reSpecifiedKeys.includes(key)) {
      args.push(`${key}:"${value}"`);
    } else if (value) {
      args.push(`${key}="${value}"`);
    }
  }

  return args.join(" ");
}

/**
 * Detect if a given Node.js runtime supports ESM (ECMAScript modules)
 */
function isEsmRuntime(runtime: Runtime): boolean {
  const unsupportedRuntimes = [
    Runtime.NODEJS,
    Runtime.NODEJS_4_3,
    Runtime.NODEJS_6_10,
    Runtime.NODEJS_8_10,
    Runtime.NODEJS_10_X,
    Runtime.NODEJS_12_X,
  ];

  return !unsupportedRuntimes.some((r) => {
    return r.family === runtime.family && r.name === runtime.name;
  });
}
