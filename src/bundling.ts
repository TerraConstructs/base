// https://github.com/aws/aws-cdk/blob/v2.186.0/packages/aws-cdk-lib/core/lib/bundling.ts

import { spawnSync } from "child_process";
import * as crypto from "crypto";
import { isAbsolute, join } from "path";
import { BundlingFileAccess, DockerBundler } from "@cdktn/bundler-docker";
import type { DockerBundlerProps } from "@cdktn/bundler-docker";
import { LocalBundler } from "@cdktn/bundler-local";
import type { LocalBundlerProps } from "@cdktn/bundler-local";
import { BundlerKey, BundleResult } from "cdktn";
import type { IAssetBundler, BundleOptions } from "cdktn";
import { DockerCacheOption } from "./assets";
import { ExecutionError } from "./errors";
import { FileSystem } from "./fs";
import { dockerExec } from "./private/docker-exec";
import { quiet, reset } from "./private/jsii-deprecated";

// Re-export the cdktn bundling model: `DockerBundler` and `LocalBundler` live
// in `@cdktn/bundler-docker`/`@cdktn/bundler-local` and implement
// `IAssetBundler` (returning a `BundleResult` from `bundle()`), so
// TerraConstructs forwards them rather than wrapping or reimplementing.
//
// The published `@cdktn/bundler-docker` only runs registry images, so the
// image helpers TerraConstructs needs (`DockerImage.fromBuild` for
// `Code.fromDockerBuild` and the esbuild Docker fallback, `cp`,
// `volumesFrom`) stay defined below.
export {
  BundlingFileAccess,
  DockerBundler,
  LocalBundler,
  BundlerKey,
  BundleResult,
};
export type {
  DockerBundlerProps,
  LocalBundlerProps,
  IAssetBundler,
  BundleOptions,
};

/**
 * Methods to build Docker CLI arguments for builds using secrets.
 *
 * Docker BuildKit must be enabled to use build secrets.
 *
 * @see https://docs.docker.com/build/buildkit/
 */
export class DockerBuildSecret {
  /**
   * A Docker build secret from a file source
   * @param src The path to the source file, relative to the build directory.
   * @returns The latter half required for `--secret`
   */
  public static fromSrc(src: string): string {
    return `src=${src}`;
  }
}

/**
 * The type of output that a bundling operation is producing.
 *
 */
export enum BundlingOutput {
  /**
   * The bundling output directory includes a single .zip or .jar file which
   * will be used as the final bundle. If the output directory does not
   * include exactly a single archive, bundling will fail.
   */
  ARCHIVED = "archived",

  /**
   * The bundling output directory contains one or more files which will be
   * archived and uploaded as a .zip file to S3.
   */
  NOT_ARCHIVED = "not-archived",

  /**
   * If the bundling output directory contains a single archive file (zip or jar)
   * it will be used as the bundle output as-is. Otherwise, all the files in the bundling output directory will be zipped.
   */
  AUTO_DISCOVER = "auto-discover",

  /**
   * The bundling output directory includes a single file which
   * will be used as the final bundle. If the output directory does not
   * include exactly a single file, bundling will fail.
   *
   * Similar to ARCHIVED but for non-archive files
   */
  SINGLE_FILE = "single-file",
}

/**
 * A Docker image used for asset bundling
 *
 * @deprecated use DockerImage
 */
export class BundlingDockerImage {
  /**
   * Reference an image on DockerHub or another online registry.
   *
   * @param image the image name
   */
  public static fromRegistry(image: string) {
    return new DockerImage(image);
  }

  /**
   * Reference an image that's built directly from sources on disk.
   *
   * @param path The path to the directory containing the Docker file
   * @param options Docker build options
   *
   * @deprecated use DockerImage.fromBuild()
   */
  public static fromAsset(
    path: string,
    options: DockerBuildOptions = {},
  ): BundlingDockerImage {
    return DockerImage.fromBuild(path, options);
  }

  /** @param image The Docker image */
  protected constructor(
    public readonly image: string,
    private readonly _imageHash?: string,
  ) {}

  /**
   * Provides a stable representation of this image for JSON serialization.
   *
   * @return The overridden image name if set or image hash name in that order
   */
  public toJSON() {
    return this._imageHash ?? this.image;
  }

  /**
   * Runs a Docker image
   */
  public run(options: DockerRunOptions = {}) {
    const volumes = options.volumes || [];
    const environment = options.environment || {};
    const entrypoint = options.entrypoint?.[0] || null;
    const command = [
      ...(options.entrypoint?.[1] ? [...options.entrypoint.slice(1)] : []),
      ...(options.command ? [...options.command] : []),
    ];

    const dockerArgs: string[] = [
      "run",
      "--rm",
      ...(options.securityOpt ? ["--security-opt", options.securityOpt] : []),
      ...(options.network ? ["--network", options.network] : []),
      ...(options.platform ? ["--platform", options.platform] : []),
      ...(options.user ? ["-u", options.user] : []),
      ...(options.volumesFrom
        ? flatten(options.volumesFrom.map((v) => ["--volumes-from", v]))
        : []),
      ...flatten(
        volumes.map((v) => [
          "-v",
          `${v.hostPath}:${v.containerPath}:${isSeLinux() ? "z," : ""}${v.consistency ?? DockerVolumeConsistency.DELEGATED}`,
        ]),
      ),
      ...flatten(
        Object.entries(environment).map(([k, v]) => ["--env", `${k}=${v}`]),
      ),
      ...(options.workingDirectory ? ["-w", options.workingDirectory] : []),
      ...(entrypoint ? ["--entrypoint", entrypoint] : []),
      this.image,
      ...command,
    ];

    dockerExec(dockerArgs);
  }

  /**
   * Copies a file or directory out of the Docker image to the local filesystem.
   *
   * If `outputPath` is omitted the destination path is a temporary directory.
   *
   * @param imagePath the path in the Docker image
   * @param outputPath the destination path for the copy operation
   * @returns the destination path
   */
  public cp(imagePath: string, outputPath?: string): string {
    const { stdout } = dockerExec(["create", this.image], {}); // Empty options to avoid stdout redirect here
    const match = stdout.toString().match(/([0-9a-f]{16,})/);
    if (!match) {
      throw new ExecutionError(
        "Failed to extract container ID from Docker create output",
      );
    }

    const containerId = match[1];
    const containerPath = `${containerId}:${imagePath}`;
    const destPath = outputPath ?? FileSystem.mkdtemp("tcons-docker-cp-");
    try {
      dockerExec(["cp", containerPath, destPath]);
      return destPath;
    } catch (err) {
      throw new ExecutionError(
        `Failed to copy files from ${containerPath} to ${destPath}: ${err}`,
      );
    } finally {
      dockerExec(["rm", "-v", containerId]);
    }
  }
}

/**
 * A Docker image
 */
export class DockerImage extends BundlingDockerImage {
  /**
   * Builds a Docker image
   *
   * @param path The path to the directory containing the Docker file
   * @param options Docker build options
   */
  public static fromBuild(path: string, options: DockerBuildOptions = {}) {
    const buildArgs = options.buildArgs || {};

    if (options.file && isAbsolute(options.file)) {
      throw new Error(
        `"file" must be relative to the docker build directory. Got ${options.file}`,
      );
    }

    // Image tag derived from path and build options
    const input = JSON.stringify({ path, ...options });
    const tagHash = crypto.createHash("sha256").update(input).digest("hex");
    const tag = `tcons-${tagHash}`;

    const dockerArgs: string[] = [
      "build",
      "-t",
      tag,
      ...(options.file ? ["-f", join(path, options.file)] : []),
      ...(options.platform ? ["--platform", options.platform] : []),
      ...(options.targetStage ? ["--target", options.targetStage] : []),
      ...(options.cacheFrom
        ? [
            ...options.cacheFrom
              .map((cacheFrom) => [
                "--cache-from",
                this.cacheOptionToFlag(cacheFrom),
              ])
              .flat(),
          ]
        : []),
      ...(options.cacheTo
        ? ["--cache-to", this.cacheOptionToFlag(options.cacheTo)]
        : []),
      ...(options.cacheDisabled ? ["--no-cache"] : []),
      ...flatten(
        Object.entries(buildArgs).map(([k, v]) => ["--build-arg", `${k}=${v}`]),
      ),
      path,
    ];

    dockerExec(dockerArgs);

    // Fingerprints the directory containing the Dockerfile we're building and
    // differentiates the fingerprint based on build arguments. We do this so
    // we can provide a stable image hash. Otherwise, the image ID will be
    // different every time the Docker layer cache is cleared, due primarily to
    // timestamps.
    const hash = FileSystem.fingerprint(path, {
      extraHash: JSON.stringify(options),
    });
    return new DockerImage(tag, hash);
  }

  /**
   * Reference an image on DockerHub or another online registry.
   *
   * @param image the image name
   */
  public static override fromRegistry(image: string) {
    return new DockerImage(image);
  }

  private static cacheOptionToFlag(option: DockerCacheOption): string {
    let flag = `type=${option.type}`;
    if (option.params) {
      flag +=
        "," +
        Object.entries(option.params)
          .map(([k, v]) => `${k}=${v}`)
          .join(",");
    }
    return flag;
  }

  /** The Docker image */
  public readonly image: string;

  constructor(image: string, _imageHash?: string) {
    // It is preferable for the deprecated class to inherit a non-deprecated class.
    // However, in this case, the opposite has occurred which is incompatible with
    // a deprecation feature. See https://github.com/aws/jsii/issues/3102.
    const deprecated = quiet();

    super(image, _imageHash);

    reset(deprecated);
    this.image = image;
  }

  /**
   * Provides a stable representation of this image for JSON serialization.
   *
   * @return The overridden image name if set or image hash name in that order
   */
  public toJSON() {
    // It is preferable for the deprecated class to inherit a non-deprecated class.
    // However, in this case, the opposite has occurred which is incompatible with
    // a deprecation feature. See https://github.com/aws/jsii/issues/3102.
    const deprecated = quiet();

    const json = super.toJSON();

    reset(deprecated);
    return json;
  }

  /**
   * Runs a Docker image
   */
  public run(options: DockerRunOptions = {}) {
    // It is preferable for the deprecated class to inherit a non-deprecated class.
    // However, in this case, the opposite has occurred which is incompatible with
    // a deprecation feature. See https://github.com/aws/jsii/issues/3102.
    const deprecated = quiet();

    const result = super.run(options);

    reset(deprecated);
    return result;
  }

  /**
   * Copies a file or directory out of the Docker image to the local filesystem.
   *
   * If `outputPath` is omitted the destination path is a temporary directory.
   *
   * @param imagePath the path in the Docker image
   * @param outputPath the destination path for the copy operation
   * @returns the destination path
   */
  public cp(imagePath: string, outputPath?: string): string {
    // It is preferable for the deprecated class to inherit a non-deprecated class.
    // However, in this case, the opposite has occurred which is incompatible with
    // a deprecation feature. See https://github.com/aws/jsii/issues/3102.
    const deprecated = quiet();

    const result = super.cp(imagePath, outputPath);

    reset(deprecated);
    return result;
  }
}

/**
 * A Docker volume
 */
export interface DockerVolume {
  /**
   * The path to the file or directory on the host machine
   */
  readonly hostPath: string;

  /**
   * The path where the file or directory is mounted in the container
   */
  readonly containerPath: string;

  /**
   * Mount consistency. Only applicable for macOS
   *
   * @default DockerConsistency.DELEGATED
   * @see https://docs.docker.com/storage/bind-mounts/#configure-mount-consistency-for-macos
   */
  readonly consistency?: DockerVolumeConsistency;
}

/**
 * Supported Docker volume consistency types. Only valid on macOS due to the way file storage works on Mac
 */
export enum DockerVolumeConsistency {
  /**
   * Read/write operations inside the Docker container are applied immediately on the mounted host machine volumes
   */
  CONSISTENT = "consistent",
  /**
   * Read/write operations on mounted Docker volumes are first written inside the container and then synchronized to the host machine
   */
  DELEGATED = "delegated",
  /**
   * Read/write operations on mounted Docker volumes are first applied on the host machine and then synchronized to the container
   */
  CACHED = "cached",
}

/**
 * Docker run options
 */
export interface DockerRunOptions {
  /**
   * The entrypoint to run in the container.
   *
   * @default - run the entrypoint defined in the image
   */
  readonly entrypoint?: string[];

  /**
   * The command to run in the container.
   *
   * @default - run the command defined in the image
   */
  readonly command?: string[];

  /**
   * Docker volumes to mount.
   *
   * @default - no volumes are mounted
   */
  readonly volumes?: DockerVolume[];

  /**
   * Where to mount the specified volumes from
   * @see https://docs.docker.com/engine/reference/commandline/run/#mount-volumes-from-container---volumes-from
   * @default - no containers are specified to mount volumes from
   */
  readonly volumesFrom?: string[];

  /**
   * The environment variables to pass to the container.
   *
   * @default - no environment variables.
   */
  readonly environment?: { [key: string]: string };

  /**
   * Working directory inside the container.
   *
   * @default - image default
   */
  readonly workingDirectory?: string;

  /**
   * The user to use when running the container.
   *
   * @default - root or image default
   */
  readonly user?: string;

  /**
   * [Security configuration](https://docs.docker.com/engine/reference/run/#security-configuration)
   * when running the docker container.
   *
   * @default - no security options
   */
  readonly securityOpt?: string;

  /**
   * Docker [Networking options](https://docs.docker.com/engine/reference/commandline/run/#connect-a-container-to-a-network---network)
   *
   * @default - no networking options
   */
  readonly network?: string;

  /**
   * Set platform if server is multi-platform capable. _Requires Docker Engine API v1.38+_.
   *
   * Example value: `linux/amd64`
   *
   * @default - no platform specified
   */
  readonly platform?: string;
}

/**
 * Docker build options
 */
export interface DockerBuildOptions {
  /**
   * Build args
   *
   * @default - no build args
   */
  readonly buildArgs?: { [key: string]: string };

  /**
   * Name of the Dockerfile, must relative to the docker build path.
   *
   * @default `Dockerfile`
   */
  readonly file?: string;

  /**
   * Set platform if server is multi-platform capable. _Requires Docker Engine API v1.38+_.
   *
   * Example value: `linux/amd64`
   *
   * @default - no platform specified
   */
  readonly platform?: string;

  /**
   * Set build target for multi-stage container builds. Any stage defined afterwards will be ignored.
   *
   * Example value: `build-env`
   *
   * @default - Build all stages defined in the Dockerfile
   */
  readonly targetStage?: string;

  /**
   * Cache from options to pass to the `docker build` command.
   *
   * @default - no cache from args are passed
   */
  readonly cacheFrom?: DockerCacheOption[];

  /**
   * Cache to options to pass to the `docker build` command.
   *
   * @default - no cache to args are passed
   */
  readonly cacheTo?: DockerCacheOption;

  /**
   * Disable the cache and pass `--no-cache` to the `docker build` command.
   *
   * @default - cache is used
   */
  readonly cacheDisabled?: boolean;
}

function flatten(x: string[][]) {
  return Array.prototype.concat([], ...x);
}

function isSeLinux(): boolean {
  if (process.platform != "linux") {
    return false;
  }
  try {
    const prog = "selinuxenabled";
    const proc = spawnSync(prog, [], {
      stdio: [
        // show selinux status output
        "pipe", // get value of stdio
        process.stderr, // redirect stdout to stderr
        "inherit", // inherit stderr
      ],
    });
    if (proc.error) {
      // selinuxenabled not a valid command, therefore not enabled
      return false;
    }
    if (proc.status == 0) {
      // selinux enabled
      return true;
    } else {
      // selinux not enabled
      return false;
    }
  } catch (e) {
    // If anything goes wrong, assume SELinux is not enabled
    return false;
  }
}
