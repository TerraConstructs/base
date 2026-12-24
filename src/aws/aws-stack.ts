import * as cxschema from "@aws-cdk/cloud-assembly-schema";
import { Fact, RegionInfo } from "@aws-cdk/region-info";
import {
  dataAwsAvailabilityZones,
  dataAwsCallerIdentity,
  dataAwsPartition,
  dataAwsRegion,
  dataAwsServicePrincipal,
  provider,
  s3Bucket,
} from "@cdktn/provider-aws";
import { provider as cfncompatProvider } from "@cdktn/provider-cfncompat";
import { provider as timeProvider } from "@cdktn/provider-time";
import {
  Annotations,
  TerraformStack,
  TerraformIterator,
  Token,
  Fn,
  ResourceTerraformIterator,
} from "cdktn";
import { Construct, IConstruct } from "constructs";
import { Arn, ArnComponents, ArnFormat } from "./arn";
import { CfncompatProviderConfig } from "./cfncompat-provider-config.generated";
import * as cxapi from "./cx-api";
import { AwsProviderConfig } from "./provider-config.generated";
import { IAssetManager } from "../asset-manager";
import {
  DockerImageAssetLocation,
  DockerImageAssetSource,
  FileAssetLocation,
  FileAssetSource,
} from "../assets";
import { StackBaseProps, StackBase, IStack } from "../stack-base";
import { AwsAssetManagerOptions, AwsAssetManager } from "./aws-asset-manager";
import { toTerraformIdentifier } from "./util";
import { ValidationError } from "../errors";
import { deployTimeLookup } from "./region-lookup";
import { SKIP_DEPENDENCY_PROPAGATION } from "../private/terraform-dependables-aspect";
// import { TagType } from "./aws-construct";
// import { TagManager, ITaggableV2 } from "./tag-manager";

const AWS_STACK_SYMBOL = Symbol.for("terraconstructs/lib/aws.AwsStack");

/**
 * Cache key used for region-scoped lookups that target the stack's own
 * provider region (i.e. no explicit region was requested).
 */
const DEFAULT_REGION_KEY = "default_region";

export interface AwsStackProps extends StackBaseProps {
  /**
   * The AWS Provider configuration (without the alias field)
   */
  readonly providerConfig?: AwsProviderConfig;

  /**
   * The Cfncompat Provider configuration (without the alias field), used by
   * `CustomResource` to drive the `cfncompat_custom_resource` Terraform
   * resource.
   *
   * Unless set here, the credential settings of `providerConfig` (`accessKey`,
   * `secretKey`, `token`, `assumeRole`, `assumeRoleWithWebIdentity`, `profile`,
   * `sharedConfigFiles`, `sharedCredentialsFiles`) are inherited, so custom
   * resource handlers are invoked with the identity that deployed them. Keys set
   * here win. A role chain or token-valued role list is not inherited (warning).
   *
   * @default - the stack's region and the AWS provider's credential settings
   */
  readonly cfncompatProviderConfig?: CfncompatProviderConfig;

  /**
   * Asset manager for handling file and Docker image assets
   *
   * @default - AwsAssetManager with default settings
   */
  readonly assetManager?: IAssetManager;

  /**
   * Asset Management options
   *
   * Use this to reference existing S3 Bucket and ECR Repository for assets.
   *
   * @default - Stack creates Bucket and Repository on demand
   */
  readonly assetOptions?: AwsAssetManagerOptions;
}

// TODO: Re-add ITaggableV2
export interface IAwsStack extends IStack {
  /**
   * The AWS Region for the TerraConstruct
   */
  readonly region: string;
  /**
   * The AWS Account for the TerraConstruct
   */
  readonly account: string;
  /**
   * The AWS Partition for the TerraConstruct
   */
  readonly partition: string;

  /**
   * The service Principal Id for a specific service
   *
   * @param serviceName The service name to get the service principal ID for
   * @param region The region to get the service principal ID for
   */
  servicePrincipalName(serviceName: string, region?: string): string;
  // /**
  //  * Produce the Token's value at resolution time
  //  */
  // resolve<T>(obj: T): T;

  /**
   * Register a file asset on this Stack
   */
  addFileAsset(asset: FileAssetSource): FileAssetLocation;

  /**
   * Register a docker image asset on this Stack
   */
  addDockerImageAsset(asset: DockerImageAssetSource): DockerImageAssetLocation;
}

interface AwsLookup {
  awsProvider: provider.AwsProvider;
  dataAwsRegion?: dataAwsRegion.DataAwsRegion;
  dataAwsCallerIdentity?: dataAwsCallerIdentity.DataAwsCallerIdentity;
  dataAwsPartition?: dataAwsPartition.DataAwsPartition;
  // AWS Availability Zones data sources keyed by region (DEFAULT_REGION_KEY for
  // the stack's own provider region).
  dataAwsAvailabilityZones: Record<
    string,
    dataAwsAvailabilityZones.DataAwsAvailabilityZones
  >;
  // AWS Service Principals by region and by service
  dataAwsServicePrincipals: Record<
    string,
    Record<string, dataAwsServicePrincipal.DataAwsServicePrincipal>
  >;
}

/**
 * A Terraform stack constrained to a single AWS Account/Region to simulate CFN behavior.
 *
 * @example
 * import { App } from "cdktn";
 * import { aws } from "terraconstructs";
 *
 * const app = new App();
 * const stack = new aws.AwsStack(app, "MyStack", {
 *   environmentName: "dev",
 *   providerConfig: { region: "us-east-1" },
 * });
 * new aws.storage.Bucket(stack, "Data");
 * app.synth();
 */
export class AwsStack extends StackBase implements IAwsStack {
  // ref: https://github.com/aws/aws-cdk/blob/v2.150.0/packages/aws-cdk-lib/core/lib/stack.ts#L204

  /**
   * Return whether the given object is a Stack.
   *
   * attribute detection since as 'instanceof' potentially fails across Library releases.
   */
  public static isAwsStack(x: any): x is AwsStack {
    return x !== null && typeof x === "object" && AWS_STACK_SYMBOL in x;
  }

  // ref: https://github.com/aws/aws-cdk/blob/v2.150.0/packages/aws-cdk-lib/core/lib/stack.ts#L212

  /**
   * Looks up the first stack scope in which `construct` is defined. Fails if there is no stack up the tree or the stack is not an AwsStack.
   * @param construct The construct to start the search from.
   */
  public static ofAwsConstruct(construct: IConstruct): AwsStack {
    const s = TerraformStack.of(construct);
    if (AwsStack.isAwsStack(s)) {
      return s;
    }
    throw new ValidationError(
      `Resource '${construct.constructor?.name}' at '${construct.node.path}' should be created in the scope of an AwsStack, but no AwsStack found`,
      construct,
    );
  }

  /**
   * Asset manager for handling file and Docker image assets
   */
  private _assetManager?: IAssetManager;

  // /**
  //  * Tags to be applied to the stack.
  //  */
  // public readonly cdkTagManager: TagManager;

  private _lookup?: AwsLookup;
  private regionalAwsProviders: { [region: string]: provider.AwsProvider } = {};

  /**
   * Lists all missing contextual information.
   * This is returned when the stack is synthesized under the 'missing' attribute
   * and allows tooling to obtain the context and re-synthesize.
   */
  private readonly _missingContext: cxschema.MissingContext[];

  /**
   * Cache these tokens for reliable comparisons.
   *
   * Every call for the same Token will produce a new unique string, no
   * attempt is made to deduplicate. Token objects should cache the
   * value themselves, if required.
   *
   * dataSource.getSTringattribute -> Token.asString -> tokenMap.registerString
   * ref:
   * - https://github.com/hashicorp/terraform-cdk/blob/v0.20.10/packages/cdktf/lib/terraform-data-source.ts#L68
   * - https://github.com/hashicorp/terraform-cdk/blob/v0.20.10/packages/cdktf/lib/tokens/private/token-map.ts#L50-L66
   */
  private readonly _providerConfig: AwsProviderConfig | undefined;
  private readonly _cfncompatProviderConfig:
    | CfncompatProviderConfig
    | undefined;
  private readonly _assetOptions: AwsAssetManagerOptions | undefined;
  private _regionToken: string;
  private _accountIdToken: string | undefined;
  private _paritionToken: string | undefined;
  private _urlSuffixToken: string | undefined;
  private cfncompatProviderSingleton?: cfncompatProvider.CfncompatProvider;
  private customResourceResponseBucketSingleton?: s3Bucket.S3Bucket;
  private timeProviderSingleton?: timeProvider.TimeProvider;

  constructor(scope?: Construct, id?: string, props: AwsStackProps = {}) {
    super(scope, id, props);
    // this.cdkTagManager = new TagManager(
    //   TagType.KEY_VALUE,
    //   "cdktf:stack",
    //   props.providerConfig.defaultTags,
    // );
    this._missingContext = new Array<cxschema.MissingContext>();
    this._providerConfig = props.providerConfig;
    this._cfncompatProviderConfig = props.cfncompatProviderConfig;
    this._assetOptions = props.assetOptions;
    this._assetManager = props.assetManager;
    this._regionToken = "";

    // these should never depend on anything (HACK to avoid cycles)
    Object.defineProperty(this, AWS_STACK_SYMBOL, { value: true });
  }

  private get lookup(): AwsLookup {
    // Initialize default AWS provider
    this._lookup ??= {
      awsProvider: new provider.AwsProvider(this, "defaultAwsProvider", {
        // defaultTags: this.cdkTagManager.renderedTags,
        ...(this._providerConfig ?? {}),
      }),
      dataAwsAvailabilityZones: {},
      dataAwsServicePrincipals: {},
    };
    return this._lookup;
  }

  private get assetManager(): IAssetManager {
    // Initialize asset manager
    this._assetManager ??= new AwsAssetManager(this, {
      region: this.region,
      account: this.account,
      partition: this.partition,
      urlSuffix: this.urlSuffix,
      qualifier: this.gridUUID,
      ...(this._assetOptions || {}),
    });
    return this._assetManager;
  }

  public get provider(): provider.AwsProvider {
    return this.lookup.awsProvider;
  }

  /**
   * A singleton Cfncompat Provider used by `CustomResource` to drive the
   * `cfncompat_custom_resource` Terraform resource.
   *
   * Lazily instantiated on first access, so stacks that never create a
   * `CustomResource` never synthesize a `cfncompat` provider block.
   */
  public get cfncompatProvider(): cfncompatProvider.CfncompatProvider {
    if (!this.cfncompatProviderSingleton) {
      this.cfncompatProviderSingleton = new cfncompatProvider.CfncompatProvider(
        this,
        "CfncompatProvider",
        {
          region: this.region,
          ...this.inheritedCfncompatCredentials(),
          ...(this._cfncompatProviderConfig ?? {}),
        },
      );
    }
    return this.cfncompatProviderSingleton;
  }

  /**
   * Credential settings the cfncompat provider takes from `providerConfig`, so it
   * invokes handlers in the account the AWS provider deploys to.
   */
  private inheritedCfncompatCredentials(): Partial<CfncompatProviderConfig> {
    const aws = this._providerConfig;
    if (!aws) return {};
    const explicit = this._cfncompatProviderConfig ?? {};
    const single = <T>(name: string, value: T[] | unknown): T | undefined => {
      if (value === undefined) return undefined;
      // An unresolved list token is a one-element array at synth time, so check it first.
      const unresolved = Token.isUnresolved(value);
      if (!unresolved && Array.isArray(value) && value.length === 1) {
        return value[0] as T;
      }
      // cfncompat takes a single block: no role chaining, no token-valued lists.
      if (!(explicit as Record<string, unknown>)[name]) {
        Annotations.of(this).addWarning(
          `providerConfig.${name} cannot be inherited by the cfncompat provider (${
            !unresolved && Array.isArray(value)
              ? `${value.length} entries`
              : "not a literal list"
          }); set cfncompatProviderConfig.${name} explicitly.`,
        );
      }
      return undefined;
    };
    return {
      assumeRole: single<cfncompatProvider.CfncompatProviderAssumeRole>(
        "assumeRole",
        aws.assumeRole,
      ),
      assumeRoleWithWebIdentity:
        single<cfncompatProvider.CfncompatProviderAssumeRoleWithWebIdentity>(
          "assumeRoleWithWebIdentity",
          aws.assumeRoleWithWebIdentity,
        ),
      accessKey: aws.accessKey,
      secretKey: aws.secretKey,
      token: aws.token,
      profile: aws.profile,
      sharedConfigFiles: aws.sharedConfigFiles,
      sharedCredentialsFiles: aws.sharedCredentialsFiles,
    };
  }

  /**
   * The `hashicorp/time` provider for this stack, used by constructs that
   * need a `time_sleep` (for example to wait for IAM propagation).
   *
   * Lazily instantiated on first access, so stacks that never need it never
   * synthesize a `time` provider block.
   */
  public get timeProvider(): timeProvider.TimeProvider {
    if (!this.timeProviderSingleton) {
      this.timeProviderSingleton = new timeProvider.TimeProvider(
        this,
        "TimeProvider",
      );
    }
    return this.timeProviderSingleton;
  }

  /**
   * Name of the per-stack S3 bucket used as the default response transport
   * for `CustomResource`s in this stack (the pre-signed PUT/GET URL the
   * handler uses to deliver its response).
   *
   * The bucket is a plain `aws_s3_bucket` (`force_destroy`), lazily created on
   * first access. Returns `undefined` when
   * `cfncompatProviderConfig.customResourceBucket` is set, deferring to the
   * provider's own default bucket instead.
   */
  public get customResourceResponseBucketName(): string | undefined {
    if (this._cfncompatProviderConfig?.customResourceBucket) {
      return undefined;
    }
    if (!this.customResourceResponseBucketSingleton) {
      // L1 rather than `storage.Bucket`: `storage/bucket.ts` imports `AwsStack`,
      // so using the L2 here would be an import cycle. Naming and tags match
      // what the L2 (a `TerraConstructBase`) would produce.
      const id = "CustomResourceResponsesBucket";
      const bucket = new s3Bucket.S3Bucket(this, id, {
        // force_destroy: response objects are written by handlers at apply time
        // and are not tracked in state, so destroy would fail on a non-empty bucket.
        forceDestroy: true,
        tags: {
          "grid:EnvironmentName": this.environmentName,
          "grid:UUID": this.gridUUID,
          Name: `${this.environmentName}-${id}`,
        },
      });
      // Bucket names must be lowercase and 3-63 characters long. Derived from
      // the bucket's own construct path, so it needs the node to exist first.
      bucket.bucketPrefix = this.uniqueResourceNamePrefix(bucket, {
        prefix: this.gridUUID + "-",
        lowerCase: true,
        allowedSpecialCharacters: ".-",
        maxLength: 63,
      });
      this.customResourceResponseBucketSingleton = bucket;
    }
    return this.customResourceResponseBucketSingleton.bucket;
  }

  /**
   * Get the Region of the AWS Stack
   */
  public get region(): string {
    if (this.lookup.awsProvider.region) {
      this._regionToken = this.lookup.awsProvider.region;
    } else if (!this._regionToken && !this.lookup.dataAwsRegion) {
      const region = new dataAwsRegion.DataAwsRegion(this, "Region", {
        provider: this.lookup.awsProvider,
      });
      // these should never depend on anything (HACK to avoid cycles)
      Object.defineProperty(region, SKIP_DEPENDENCY_PROPAGATION, {
        value: true,
      });
      this.lookup.dataAwsRegion = region;
      this._regionToken = this.lookup.dataAwsRegion.name;
    }
    return this._regionToken;
  }

  private get dataAwsCallerIdentity(): dataAwsCallerIdentity.DataAwsCallerIdentity {
    if (!this.lookup.dataAwsCallerIdentity) {
      const identity = new dataAwsCallerIdentity.DataAwsCallerIdentity(
        this,
        "CallerIdentity",
        {
          provider: this.lookup.awsProvider,
        },
      );
      // these should never depend on anything (HACK to avoid cycles)
      Object.defineProperty(identity, SKIP_DEPENDENCY_PROPAGATION, {
        value: true,
      });
      this.lookup.dataAwsCallerIdentity = identity;
    }
    return this.lookup.dataAwsCallerIdentity;
  }

  /**
   * Get (or lazily create) the `aws_availability_zones` data source for a
   * region.
   *
   * When `region` is omitted the data source resolves against the stack's
   * default provider region. When `region` is provided the AWS provider v6
   * per-resource `region` argument is used to query that region directly,
   * without requiring a separate provider alias.
   */
  private getDataAwsAvailabilityZones(
    region?: string,
  ): dataAwsAvailabilityZones.DataAwsAvailabilityZones {
    const key = region ?? DEFAULT_REGION_KEY;
    if (!this.lookup.dataAwsAvailabilityZones[key]) {
      const azs = new dataAwsAvailabilityZones.DataAwsAvailabilityZones(
        this,
        region
          ? `AvailabilityZones_${toTerraformIdentifier(region)}`
          : "AvailabilityZones",
        {
          provider: this.lookup.awsProvider,
          // undefined for the default region -> omitted from synthesized output
          region,
        },
      );
      // these should never depend on anything (HACK to avoid cycles)
      Object.defineProperty(azs, SKIP_DEPENDENCY_PROPAGATION, { value: true });
      this.lookup.dataAwsAvailabilityZones[key] = azs;
    }
    return this.lookup.dataAwsAvailabilityZones[key];
  }

  private get dataAwsPartition(): dataAwsPartition.DataAwsPartition {
    if (!this.lookup.dataAwsPartition) {
      const partition = new dataAwsPartition.DataAwsPartition(
        this,
        "Partitition",
        {
          provider: this.lookup.awsProvider,
        },
      );
      // these should never depend on anything (HACK to avoid cycles)
      Object.defineProperty(partition, SKIP_DEPENDENCY_PROPAGATION, {
        value: true,
      });
      this.lookup.dataAwsPartition = partition;
    }
    return this.lookup.dataAwsPartition;
  }

  private getRegionalAwsProvider(region: string): provider.AwsProvider {
    if (!this.regionalAwsProviders[region]) {
      this.regionalAwsProviders[region] = new provider.AwsProvider(
        this,
        `aws_${toTerraformIdentifier(region)}`,
        {
          region,
          alias: toTerraformIdentifier(region),
        },
      );
    }
    return this.regionalAwsProviders[region];
  }

  /**
   * Get the Account of the AWS Stack
   */
  public get account(): string {
    if (!this._accountIdToken) {
      this._accountIdToken = this.dataAwsCallerIdentity.accountId;
    }
    return this._accountIdToken;
  }

  /**
   * Get the Partition of the AWS Stack
   */
  public get partition() {
    if (!this._paritionToken) {
      this._paritionToken = this.dataAwsPartition.partition;
    }
    return this._paritionToken;
  }

  /**
   * Base DNS domain name for the current partition (e.g., amazonaws.com in AWS Commercial, amazonaws.com.cn in AWS China).
   */
  public get urlSuffix() {
    if (!this._urlSuffixToken) {
      this._urlSuffixToken = this.dataAwsPartition.dnsSuffix;
    }
    return this._urlSuffixToken;
  }

  /**
   * Return the service principal name based on the region it's used in.
   *
   * Some service principal names used to be different for different partitions,
   * and some were not.
   *
   * These days all service principal names are standardized, and they are all
   * of the form `<servicename>.amazonaws.com`.
   *
   * To avoid breaking changes, handling is provided for services added with the formats below,
   * however, no additional handling will be added for new regions or partitions.
   *   - s3
   *   - s3.amazonaws.com
   *   - s3.amazonaws.com.cn
   *   - s3.c2s.ic.gov
   *   - s3.sc2s.sgov.gov
   *
   * @param service The service name to get the service principal ID for
   * @param region The region to get the service principal ID for
   */
  public servicePrincipalName(service: string, region?: string): string {
    if (!region) {
      region = DEFAULT_REGION_KEY;
    }

    if (Token.isUnresolved(region)) {
      throw new ValidationError(
        "Cannot determine the service principal ID because the region is a token. " +
          "You must specify the region explicitly.",
        this,
      );
    }

    // if full service name is provided, extract just the service name
    // for supported cases (as required by Terraform aws_service_principal Data Source)
    const match = service.match(
      /^([^.]+)(?:(?:\.amazonaws\.com(?:\.cn)?)|(?:\.c2s\.ic\.gov)|(?:\.sc2s\.sgov\.gov))?$/,
    );
    const serviceName = match ? match[1] : service;
    if (!this.lookup.dataAwsServicePrincipals[region]) {
      this.lookup.dataAwsServicePrincipals[region] = {};
    }
    if (!this.lookup.dataAwsServicePrincipals[region][serviceName]) {
      const svcp = new dataAwsServicePrincipal.DataAwsServicePrincipal(
        this,
        `aws_svcp_${toTerraformIdentifier(region)}_${serviceName}}`,
        {
          serviceName,
          provider:
            region === DEFAULT_REGION_KEY
              ? undefined
              : this.getRegionalAwsProvider(region),
        },
      );
      // these should never depend on anything (HACK to avoid cycles)
      Object.defineProperty(svcp, SKIP_DEPENDENCY_PROPAGATION, { value: true });
      this.lookup.dataAwsServicePrincipals[region][serviceName] = svcp;
    }
    return this.lookup.dataAwsServicePrincipals[region][serviceName].name;
  }

  /**
   * Creates an ARN from components.
   *
   * If `partition`, `region` or `account` are not specified, the stack's
   * partition, region and account will be used.
   *
   * If any component is the empty string, an empty string will be inserted
   * into the generated ARN at the location that component corresponds to.
   *
   * The ARN will be formatted as follows:
   *
   *   arn:{partition}:{service}:{region}:{account}:{resource}{sep}{resource-name}
   *
   * The required ARN pieces that are omitted will be taken from the stack that
   * the 'scope' is attached to. If all ARN pieces are supplied, the supplied scope
   * can be 'undefined'.
   */
  public formatArn(components: ArnComponents): string {
    return Arn.format(components, this);
  }

  /**
   * Given an ARN, parses it and returns components.
   *
   * IF THE ARN IS A CONCRETE STRING...
   *
   * ...it will be parsed and validated. The separator (`sep`) will be set to '/'
   * if the 6th component includes a '/', in which case, `resource` will be set
   * to the value before the '/' and `resourceName` will be the rest. In case
   * there is no '/', `resource` will be set to the 6th components and
   * `resourceName` will be set to the rest of the string.
   *
   * IF THE ARN IS A TOKEN...
   *
   * ...it cannot be validated, since we don't have the actual value yet at the
   * time of this function call. You will have to supply `sepIfToken` and
   * whether or not ARNs of the expected format usually have resource names
   * in order to parse it properly. The resulting `ArnComponents` object will
   * contain tokens for the subexpressions of the ARN, not string literals.
   *
   * If the resource name could possibly contain the separator char, the actual
   * resource name cannot be properly parsed. This only occurs if the separator
   * char is '/', and happens for example for S3 object ARNs, IAM Role ARNs,
   * IAM OIDC Provider ARNs, etc. To properly extract the resource name from a
   * Tokenized ARN, you must know the resource type and call
   * `Arn.extractResourceName`.
   *
   * @param arn The ARN string to parse
   * @param sepIfToken The separator used to separate resource from resourceName
   * @param hasName Whether there is a name component in the ARN at all. For
   * example, SNS Topics ARNs have the 'resource' component contain the topic
   * name, and no 'resourceName' component.
   *
   * @returns an ArnComponents object which allows access to the various
   * components of the ARN.
   *
   * @returns an ArnComponents object which allows access to the various
   *      components of the ARN.
   *
   * @deprecated use splitArn instead
   */
  public parseArn(
    arn: string,
    sepIfToken: string = "/",
    hasName: boolean = true,
  ): ArnComponents {
    return Arn.parse(arn, sepIfToken, hasName);
  }

  /**
   * Splits the provided ARN into its components.
   * Works both if 'arn' is a string like 'arn:aws:s3:::bucket',
   * and a Token representing a dynamic CloudFormation expression
   * (in which case the returned components will also be dynamic CloudFormation expressions,
   * encoded as Tokens).
   *
   * @param arn the ARN to split into its components
   * @param arnFormat the expected format of 'arn' - depends on what format the service 'arn' represents uses
   */
  public splitArn(arn: string, arnFormat: ArnFormat): ArnComponents {
    return Arn.split(arn, arnFormat);
  }

  /**
   * Returns iterator for all AZs that are available in the AWS environment
   * (account/region) associated with this stack (default or aliased provider).
   *
   * this will return a cdktf iterator
   *
   * https://developer.hashicorp.com/terraform/cdktf/concepts/iterators#define-iterators
   *
   * To specify a different strategy for selecting availability zones override this method.
   */
  public get availabilityZoneIterator(): ResourceTerraformIterator {
    const azs = this.getDataAwsAvailabilityZones();
    return TerraformIterator.fromDataSources(azs);
  }

  /**
   * Returns a List of Tokens for AZ names available in the stack's
   * AWS environment (account/region).
   *
   * The list length is `maxCount` which defaults to 2.
   *
   * When `region` is provided, the AZs are resolved for that region using the
   * AWS provider v6 per-resource `region` argument (no provider alias is
   * required). This is primarily useful for cross-region lookups such as
   * `Vpc.fromLookup({ region })`.
   *
   * @param maxCount the maximum number of AZs to return
   * @param region the region to resolve AZs for (defaults to the stack region)
   */
  public availabilityZones(maxCount: number = 2, region?: string): string[] {
    // TODO: Implement ContextProvider
    const azs = this.getDataAwsAvailabilityZones(region);
    const azLookups: any[] = [];
    for (let i = 0; i < maxCount; i++) {
      azLookups.push(Fn.element(azs.names, i));
    }
    return azLookups;
  }

  /**
   * Register a file asset on this Stack
   */
  public addFileAsset(asset: FileAssetSource): FileAssetLocation {
    return this.assetManager.addFileAsset(asset);
  }

  /**
   * Register a docker image asset on this Stack
   */
  public addDockerImageAsset(
    asset: DockerImageAssetSource,
  ): DockerImageAssetLocation {
    return this.assetManager.addDockerImageAsset(asset);
  }

  // /**
  //  * Resolve a tokenized value in the context of the current stack.
  //  */
  // public resolve<T>(obj: T): T {
  //   // ref: https://github.com/hashicorp/terraform-cdk/blob/v0.20.7/packages/cdktf/lib/terraform-stack.ts#L151
  //   // ref: https://github.com/aws/aws-cdk/blob/v2.150.0/packages/aws-cdk-lib/core/lib/stack.ts#L572
  //   return resolve(this, obj);
  // }

  /**
   * Indicate that a context key was expected
   *
   * Contains instructions which will be emitted into the cloud assembly on how
   * the key should be supplied.
   *
   * @param report The set of parameters needed to obtain the context
   */
  public reportMissingContextKey(report: cxschema.MissingContext) {
    this._missingContext.push(report);
  }

  /**
   * Look up a fact value for the given fact for the region of this stack
   *
   * Will return a definite value only if the region of the current stack is resolved.
   * If not, a lookup map will be added to the stack and the lookup will be done at
   * CDK deployment time.
   *
   * What regions will be included in the lookup map is controlled by the
   * `terraconstructs/core:target-partitions` context value: it must be set to a list
   * of partitions, and only regions from the given partitions will be included.
   * If no such context key is set, all regions will be included.
   *
   * This function is intended to be used by construct library authors. Application
   * builders can rely on the abstractions offered by construct libraries and do
   * not have to worry about regional facts.
   *
   * If `defaultValue` is not given, it is an error if the fact is unknown for
   * the given region.
   */
  public regionalFact(factName: string, defaultValue?: string): string {
    if (!Token.isUnresolved(this.region)) {
      const ret = Fact.find(this.region, factName) ?? defaultValue;
      if (ret === undefined) {
        throw new ValidationError(
          `region-info: don't know ${factName} for region ${this.region}. Use 'Fact.register' to provide this value.`,
          this,
        );
      }
      return ret;
    }

    const partitions = this.node.tryGetContext(cxapi.TARGET_PARTITIONS);
    if (
      partitions !== undefined &&
      partitions !== "undefined" &&
      !Array.isArray(partitions)
    ) {
      throw new ValidationError(
        `Context value '${cxapi.TARGET_PARTITIONS}' should be a list of strings, got: ${JSON.stringify(partitions)}`,
        this,
      );
    }

    const lookupMap =
      partitions !== undefined && partitions !== "undefined"
        ? RegionInfo.limitedRegionMap(factName, partitions)
        : RegionInfo.regionMap(factName);

    return deployTimeLookup(this, factName, lookupMap, defaultValue);
  }
}
