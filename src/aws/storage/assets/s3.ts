// https://github.com/aws/aws-cdk/blob/v2.186.0/packages/aws-cdk-lib/aws-s3-assets/lib/asset.ts

import * as fs from "fs";
import * as path from "path";
import { Construct } from "constructs";
import * as s3 from "..";
import * as cdk from "../../..";
import { ValidationError } from "../../../errors";
import { linkFollowing } from "../../../private/link-following";
import { AwsStack } from "../../aws-stack";
import * as kms from "../../encryption";
import * as iam from "../../iam";

export interface AssetOptions extends cdk.FileCopyOptions, cdk.AssetOptions {
  /**
   * A list of principals that should be able to read this asset from S3.
   * You can use `asset.grantRead(principal)` to grant read permissions later.
   *
   * @default - No principals that can read file asset.
   */
  readonly readers?: iam.IGrantable[];

  /**
   * Custom hash to use when identifying the specific version of the asset. For consistency,
   * this custom hash will be SHA256 hashed and encoded as hex. The resulting hash will be
   * the asset hash.
   *
   * NOTE: the source hash is used in order to identify a specific revision of the asset,
   * and used for optimizing and caching deployment activities related to this asset such as
   * packaging, uploading to Amazon S3, etc. If you chose to customize the source hash,
   * you will need to make sure it is updated every time the source changes, or otherwise
   * it is possible that some deployments will not be invalidated.
   *
   * @default - automatically calculate source hash based on the contents
   * of the source file or directory.
   *
   * @deprecated see `assetHash` and `assetHashType`
   */
  readonly sourceHash?: string;

  /**
   * Whether or not the asset needs to exist beyond deployment time; i.e.
   * are copied over to a different location and not needed afterwards.
   * Setting this property to true has an impact on the lifecycle of the asset,
   * because we will assume that it is safe to delete after the CloudFormation
   * deployment succeeds.
   *
   * For example, Lambda Function assets are copied over to Lambda during
   * deployment. Therefore, it is not necessary to store the asset in S3, so
   * we consider those deployTime assets.
   *
   * @default false
   */
  readonly deployTime?: boolean;
  /**
   * The ARN of the KMS key used to encrypt the handler code.
   * @default - the default server-side encryption with Amazon S3 managed keys(SSE-S3) key will be used.
   */
  readonly sourceKMSKey?: kms.IKey;
}

export interface AssetProps extends AssetOptions {
  /**
   * The disk location of the asset.
   *
   * The path should refer to one of the following:
   * - A regular file or a .zip file, in which case the file will be uploaded as-is to S3.
   * - A directory, in which case it will be archived into a .zip file and uploaded to S3.
   */
  readonly path: string;
}

/**
 * An asset represents a local file or directory, which is automatically uploaded to S3
 * and then can be referenced within a CDK application.
 *
 * WARNING: `FileAsset[0-9]*` and `FileAsset_S3[0-9]*` identifiers are used internally
 * by the Stack Asset Manager and will cause Id conflicts.
 */
export class Asset extends Construct implements cdk.IAsset {
  /**
   * Attribute that represents the name of the bucket this asset exists in.
   */
  public readonly s3BucketName: string;

  /**
   * Attribute which represents the S3 object key of this asset.
   */
  public readonly s3ObjectKey: string;

  /**
   * Attribute which represents the S3 URL of this asset.
   * @deprecated use `httpUrl`
   */
  public readonly s3Url: string;

  /**
   * Attribute which represents the S3 HTTP URL of this asset.
   * For example, `https://s3.us-west-1.amazonaws.com/bucket/key`
   */
  public readonly httpUrl: string;

  /**
   * Attribute which represents the S3 URL of this asset.
   * For example, `s3://bucket/key`
   */
  public readonly s3ObjectUrl: string;

  /**
   * The path to the asset, relative to the current Cloud Assembly
   *
   * If asset staging is disabled, this will just be the original path.
   * If asset staging is enabled it will be the staged path.
   */
  public readonly assetPath: string;

  /**
   * The S3 bucket in which this asset resides.
   */
  public readonly bucket: s3.IBucket;

  /**
   * Indicates if this asset is a single file. Allows constructs to ensure that the
   * correct file type was used.
   */
  public readonly isFile: boolean;

  /**
   * Indicates if this asset is a zip archive. Allows constructs to ensure that the
   * correct file type was used.
   */
  public readonly isZipArchive: boolean;

  /**
   * A cryptographic hash of the asset.
   *
   * @deprecated see `assetHash`
   */
  public readonly sourceHash: string;

  public readonly assetHash: string;

  // /**
  //  * Indicates if this asset got bundled before staged, or not.
  //  */
  // private readonly isBundled: boolean; // TODO: only needed for AWS CDK's addResourceMetadata()

  constructor(scope: Construct, id: string, props: AssetProps) {
    super(scope, id);

    if (!props.path) {
      throw new ValidationError("Asset path cannot be empty", this);
    }

    // this.isBundled = props.bundling != null;

    // A directory is zipped for upload; anything else (including an
    // already-zipped file) is uploaded as-is, matching the old inferred
    // packaging behavior.
    const resolvedPath = path.resolve(props.path);
    const isDirectory = fs.statSync(resolvedPath).isDirectory();
    const type = isDirectory ? cdk.AssetType.ARCHIVE : cdk.AssetType.FILE;

    // cdktn core keeps symlinks as links; follow them per `followSymlinks`
    // unless the asset has its own bundler.
    const assetHash = props.assetHash ?? props.sourceHash;
    const links = linkFollowing({
      follow: props.followSymlinks,
      isDirectory,
      bundler: props.bundler,
      assetHash,
      assetHashType: props.assetHashType,
    });

    const resolved = cdk.resolveSha256AssetHash({
      sourcePath: resolvedPath,
      archive: isDirectory,
      follow: props.followSymlinks,
      exclude: props.exclude,
      extraHash: props.extraHash,
      assetHash,
      assetHashType: links.assetHashType,
      bundler: links.bundler,
      scope: this,
    });

    const tfAsset = new cdk.TerraformAsset(this, "Stage", {
      path: resolvedPath,
      type,
      exclude: props.exclude,
      assetHash: resolved.assetHash,
      assetHashType: resolved.assetHashType,
      bundler: resolved.bundler,
    });
    resolved.finalize(tfAsset);

    this.assetHash = tfAsset.assetHash;
    this.sourceHash = this.assetHash;

    const stack = AwsStack.ofAwsConstruct(this);

    this.assetPath = tfAsset.path;

    this.isFile = type === cdk.AssetType.FILE;

    // A directory is zipped on upload; a file that is already zip-format
    // (.zip/.jar) is uploaded as-is but still represents a zip archive.
    this.isZipArchive =
      type === cdk.AssetType.ARCHIVE || /\.(zip|jar)$/i.test(resolvedPath);

    const location = stack.addFileAsset({
      packaging: this.isZipArchive
        ? cdk.FileAssetPackaging.ZIP_DIRECTORY
        : cdk.FileAssetPackaging.FILE,
      sourceHash: this.assetHash,
      fileName: this.assetPath,
      deployTime: props.deployTime,
    });
    this.s3BucketName = location.bucketName;
    this.s3ObjectKey = location.objectKey;
    this.s3ObjectUrl = location.objectUrl!;
    this.httpUrl = location.httpUrl;
    this.s3Url = location.httpUrl; // for backwards compatibility

    const kmsKey = location.kmsKeyArn
      ? kms.Key.fromKeyArn(this, "Key", location.kmsKeyArn)
      : undefined;

    this.bucket = s3.Bucket.fromBucketAttributes(this, "AssetBucket", {
      bucketName: this.s3BucketName,
      encryptionKey: kmsKey,
    });

    for (const reader of props.readers ?? []) {
      this.grantRead(reader);
    }
  }

  /**
   * Grants read permissions to the principal on the assets bucket.
   */
  public grantRead(grantee: iam.IGrantable) {
    // we give permissions on all files in the bucket since we don't want to
    // accidentally revoke permission on old versions when deploying a new
    // version (for example, when using Lambda traffic shifting).
    this.bucket.grantRead(grantee);
  }
}
