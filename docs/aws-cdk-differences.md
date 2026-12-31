# terraconstructs for AWS CDK users

terraconstructs ports many `aws-cdk-lib` L2 constructs to Terraform through `cdktn` (CDK Terrain, the
community fork of CDKTF). Class names, props and `grant*` methods often match AWS CDK. This page lists
where they do not. When a name is not here, check the type declarations. Do not assume the AWS CDK name exists.

Rules that prevent most errors:

1. Import `{ aws, Duration, ... }` from `"terraconstructs"`. Import `App`, `Token`, `Lazy`, `Aspects`,
   `TerraformOutput` and backends from `"cdktn"`.
2. Stacks extend `aws.AwsStack`. Region goes in `providerConfig.region`. There is no `env` prop.
3. The Lambda function class is `aws.compute.LambdaFunction`, not `Function`.
4. There is no `RemovalPolicy`. `terraform destroy` deletes everything that is not protected.
5. `lifecycle` in L2 props compiles but most constructs ignore it. Set it on `node.defaultChild`.
6. `PolicyStatement` takes `condition: [{ test, variable, values }]`, not `conditions: { ... }`.

## Imports and namespaces

There is one entry point and there are no subpath imports such as `terraconstructs/aws-lambda`. AWS
constructs are in namespaces under `aws`.

```ts
import { App, S3Backend, TerraformOutput } from "cdktn";
import { Construct } from "constructs";
import { aws, Duration, Size } from "terraconstructs";
import compute = aws.compute; // optional short name; carries types and values
```

A class has two names. The **category** namespace (`aws.compute`, `aws.storage`, ...) is the canonical one:
typings and docs use it. The **service** namespace is an alias for TypeScript and
JavaScript, named after the aws-cdk-lib module. Both give the same class, so you can mix them:

```ts
aws.apigateway.RestApi === aws.compute.RestApi; // true
```

An alias changes the namespace, not the class name: it is `aws.lambda.LambdaFunction`, not
`aws.lambda.Function`.

The alias is the module name without `aws-`, with `_` for `-`. `aws.iam` and `aws.cloudwatch` are category
namespaces that already have the service name.

| aws-cdk-lib module | category namespace (canonical) | service alias |
| --- | --- | --- |
| core: `Stack`, `Tags`, `Arn`, `CustomResource` | `aws.AwsStack`, `aws.Tags`, `aws.Arn`, `aws.CustomResource` | none |
| core: `Duration`, `Size`, `Fn` | top level of `terraconstructs` | none |
| `aws-lambda`, `aws-lambda-nodejs` | `aws.compute` | `aws.lambda`, `aws.lambda_nodejs` |
| `aws-lambda-event-sources` | `aws.compute.sources` | `aws.lambda_event_sources` |
| `aws-lambda-destinations` | `aws.compute.destinations` | `aws.lambda_destinations` |
| `aws-apigateway` (REST) | `aws.compute` | `aws.apigateway` |
| `aws-ec2` | `aws.compute` | `aws.ec2` |
| `@aws-cdk/aws-ec2-alpha` (`VpcV2`) | `aws.compute.alpha` | `aws.ec2_alpha` |
| `aws-elasticloadbalancing`, `aws-elasticloadbalancingv2` | `aws.compute` | `aws.elasticloadbalancing`, `aws.elasticloadbalancingv2` |
| `aws-elasticloadbalancingv2-targets` | `aws.compute.lbtargets` | `aws.elasticloadbalancingv2_targets` |
| `aws-autoscaling` | `aws.compute.autoscaling` | `aws.autoscaling` |
| `aws-autoscaling-common` | `aws.compute.autoscalingcommon` | `aws.autoscaling_common` |
| `aws-applicationautoscaling` | `aws.compute` | `aws.applicationautoscaling` |
| `aws-ecs`, `aws-batch` | `aws.compute.ecs`, `aws.compute.batch` | `aws.ecs`, `aws.batch` |
| `aws-stepfunctions` | `aws.compute` | `aws.stepfunctions` |
| `aws-stepfunctions-tasks` | `aws.compute.tasks` | `aws.stepfunctions_tasks` |
| `aws-s3`, `aws-dynamodb` | `aws.storage` | `aws.s3`, `aws.dynamodb` |
| `aws-ecr`, `aws-ssm` parameters | `aws.storage` | `aws.ecr`, `aws.ssm` |
| `aws-s3-assets`, `aws-ecr-assets` | `aws.storage.assets` | `aws.s3_assets`, `aws.ecr_assets` |
| `aws-s3-notifications` | `aws.storage.targets` | `aws.s3_notifications` |
| `aws-sqs`, `aws-sns` | `aws.notify` | `aws.sqs`, `aws.sns` |
| `aws-events`, `aws-kinesis` | `aws.notify` | `aws.events`, `aws.kinesis` |
| `aws-codestarnotifications` | `aws.notify` | `aws.codestarnotifications` |
| `aws-sns-subscriptions` | `aws.notify.subscriptions` | `aws.sns_subscriptions` |
| `aws-events-targets` | `aws.notify.targets` | `aws.events_targets` |
| `aws-cloudwatch` | `aws.cloudwatch` | same |
| `aws-logs` | `aws.cloudwatch` | `aws.logs` |
| `aws-cloudwatch-actions` | `aws.cloudwatch.actions` | `aws.cloudwatch_actions` |
| `aws-logs-destinations` | `aws.cloudwatch.destinations` | `aws.logs_destinations` |
| `aws-iam` | `aws.iam` | same |
| `aws-kms`, `aws-secretsmanager` | `aws.encryption` | `aws.kms`, `aws.secretsmanager` |
| `aws-cloudfront`, `aws-cloudfront-origins` | `aws.edge` (`OriginAccessIdentity`: `aws.storage`) | `aws.cloudfront` |
| `aws-route53`, `aws-certificatemanager` | `aws.edge` | `aws.route53`, `aws.certificatemanager` |
| `aws-servicediscovery` | `aws.edge.cloudmap` | `aws.servicediscovery` |

Renames and name traps:

- `lambda.Function` is `aws.compute.LambdaFunction`. `aws.edge.Function` is a CloudFront Function.
- `route53.HostedZone` is `aws.edge.DnsZone`. `acm.Certificate` is `aws.edge.PublicCertificate`.
- `logs.RetentionDays` is `aws.RetentionDays`, not in `aws.cloudwatch` or `aws.logs`.
- `aws.compute.Resource` is an API Gateway resource. `aws.compute.Alias` is a Lambda alias.
  `aws.encryption.Alias` is a KMS alias.
- `aws.notify.Schedule` is for EventBridge rules. `aws.compute.Schedule` is for application auto scaling.
- `aws.network` is a legacy namespace. Use `aws.compute.Vpc` for new code.

## App and stack setup

```ts
class ApiStack extends aws.AwsStack {
  constructor(scope: Construct, id: string, props: aws.AwsStackProps) {
    super(scope, id, props);
    const fn = new aws.compute.LambdaFunction(this, "Handler", {
      runtime: aws.compute.Runtime.NODEJS_22_X,
      handler: "index.handler",
      code: aws.compute.Code.fromInline("exports.handler = async () => ({ statusCode: 200 });"),
      timeout: Duration.seconds(10),
    });
    new aws.compute.LambdaRestApi(this, "Api", { handler: fn });
  }
}

const app = new App();
const stack = new ApiStack(app, "api-dev", {
  environmentName: "dev",
  gridUUID: "myapp-dev",
  providerConfig: { region: "us-east-1" },
});
new S3Backend(stack, {
  bucket: "my-state-bucket",
  key: "api-dev/terraform.tfstate",
  region: "us-east-1",
});
app.synth(); // required
```

All stack props are optional to the compiler. Set these three:

- `environmentName` (default `"Default"`) goes into tags and friendly names.
- `gridUUID` prefixes many physical names. It must start with a letter, contain only letters, digits and
  hyphens, and have at most 36 characters. The default derives from the stack id.
- `providerConfig` is the Terraform AWS provider configuration (`region`, `profile`, `assumeRole`,
  `defaultTags`, ...). Without `region`, `stack.region` is a token.

`stack.account` and `stack.partition` are always tokens, read from data sources at plan time. Do not
branch on them. One stack is one account and region.

**Backend.** State lives in a Terraform backend, not in CloudFormation. Add one backend construct for
each stack (`S3Backend`, `LocalBackend`, `HttpBackend`, ... from `cdktn`), or pass `gridBackendConfig`
for an HTTP backend. With none, state is a local `terraform.<stack>.tfstate` file.

**Synth output.** Each stack becomes a Terraform root module, `cdktf.out/stacks/<stack-id>/cdk.tf.json`,
with its assets beside it. There is no CloudFormation template.

**Commands.** The `cdktn` command comes from the `cdktn-cli` npm package and reads `cdktf.json`, which
replaces `cdk.json`. The names `cdktf.json` and `cdktf.out` are correct.

| AWS CDK | here |
| --- | --- |
| `cdk synth` | `cdktn synth` |
| `cdk diff` | `cdktn diff [stack]` (a `terraform plan`) |
| `cdk deploy` / `cdk destroy` | `cdktn deploy [stack]` / `cdktn destroy [stack]` |
| `cdk bootstrap` | none; see Assets |

You can also run `terraform init`, `plan` and `apply` in the stack output directory.

**Defaults that differ.** `LambdaFunction` always creates its own log group with 7 days of retention
(`logRetentionInDays`) and turns X-Ray tracing on (`tracing: aws.compute.Tracing.DISABLED` turns it off).

## Names, logical ids and deletion

### Physical names

terraconstructs generates most names at synth, from the construct path. Some services add a random suffix.

- Prefixed with `gridUUID`: buckets, queues, roles, Lambda functions, log groups, SSM parameters.
- **Not** prefixed: DynamoDB tables, REST APIs, event buses, secrets, ECR repositories. Their names come
  from the stack id and construct path. Two environments in one account and region collide if the stack ids
  are equal. Put the environment in the stack id, or set the name.

To set a name, use the AWS CDK prop (`bucketName`, `tableName`, `functionName`, `roleName`, ...). For a
prefix, use `namePrefix` on `Bucket`, `functionNamePrefix` on `LambdaFunction` or `roleNamePrefix` on `Role`.

`queueName` on `Queue` is a **prefix**: the construct path and a provider suffix follow it. For an exact
name, override the resource:

```ts
import { sqsQueue } from "@cdktn/provider-aws";

const queue = new aws.notify.Queue(stack, "Jobs");
const cfnQueue = queue.node.defaultChild as sqsQueue.SqsQueue;
cfnQueue.name = "jobs";
cfnQueue.resetNamePrefix();
```

### Terraform logical ids

The logical id is the construct path below the stack joined with `_`, plus a hash: `Jobs` gives
`aws_sqs_queue.Jobs_<hash>`. As in AWS CDK, a changed construct id or parent replaces the resource.

`overrideLogicalId()` exists on the underlying resource, but for most L2s it has **no effect and gives no
error**, because the L2 constructor has already fixed the id. To keep a resource when its path changes,
call `moveFromId("aws_sqs_queue.OldId")` on the underlying resource. To adopt an existing resource, call
`importFrom(id)` on it.

### RemovalPolicy

There is no `RemovalPolicy`, `removalPolicy` or `applyRemovalPolicy()`. Nothing is retained by default,
buckets and tables included. To protect a resource, set `lifecycle` on the underlying resource:

```ts
import { s3Bucket } from "@cdktn/provider-aws";

const bucket = new aws.storage.Bucket(stack, "Data", { versioned: true });
(bucket.node.defaultChild as s3Bucket.S3Bucket).lifecycle = { preventDestroy: true };
```

`preventDestroy` makes a plan that destroys the resource fail. It is not `RETAIN`.
`iam.Role` does pass `lifecycle` from its props. `Bucket`, `Table`, `Queue`, `Topic`, `Key`, `Secret`,
`LogGroup` and `LambdaFunction` accept it and drop it.

| Intent | Prop |
| --- | --- |
| Delete a bucket that has objects (`autoDeleteObjects`) | `forceDestroy: true` on `Bucket` |
| Delete an ECR repository that has images | `emptyOnDelete: true` on `Repository` |
| Block table deletion | `deletionProtection: true` on `Table` |
| Delete a secret with no recovery window | `recoveryWindow: Duration.days(0)` on `Secret` |
| Set the KMS deletion window | `pendingWindow` on `Key` |
| Keep a log group on destroy | `skipDestroy: true` on `LogGroup` |

### Tokens, outputs, tags

| AWS CDK | here |
| --- | --- |
| `Token`, `Aspects`, `Annotations` | same names, from `cdktn` |
| `Lazy.string` / `Lazy.any` / `Lazy.list` | `Lazy.stringValue` / `Lazy.anyValue` / `Lazy.listValue`, from `cdktn` |
| `Fn.join`, `Fn.select`, `Fn.split` | on `Fn` from `terraconstructs`, which also has every Terraform function; for a list of known length use `Fn.splitv2(delimiter, source, assumedLength)` |
| `Fn.sub`, `Fn.getAtt`, `Ref` | template literals and construct attributes such as `table.tableArn` |
| `Stack.of(x)` | `aws.AwsStack.ofAwsConstruct(x)` |
| `stack.toJsonString(obj)` | same |
| `CfnOutput` / `CfnParameter` | `TerraformOutput` / `TerraformVariable`, from `cdktn` |
| `Tags.of(x).add(k, v)` | `aws.Tags.of(x).add(k, v)`; there is no `remove` |

Most L2s also accept `registerOutputs: true` and `outputName`, which emit one Terraform output holding an
object of attributes (name, ARN, ...). Some do not, `Vpc` and `Instance` among them: use `TerraformOutput`. Every taggable resource inside an L2 gets the tags `Name`,
`grid:EnvironmentName` and `grid:UUID`.

### Cross-stack references

Pass a construct or attribute from one stack to another in the same app, as in AWS CDK. Synth adds an
output to the producer, a `terraform_remote_state` data source to the consumer and a stack dependency.
The consumer reads the producer's backend, so both must reach that state. Circular references fail synth.

- `Fn.importValue(scope, id)` does **not** read another stack. It declares a Terraform input variable that
  you must supply.
- `from*` imports (`Table.fromTableName`, `Queue.fromQueueArn`, ...) work as in AWS CDK.
- `Vpc.fromLookup` creates a data source resolved at plan time. There is no `cdk.context.json`, and values
  such as `vpc.vpcCidrBlock` are tokens at synth. When `{ isDefault: true }` is passed, TerraConstructs also
  creates one `aws_subnet` data source (`default_for_az = true`) per availability zone as public subnets so
  constructs like `Instance` work out of the box. For non-default VPCs that require subnet selection, use
  `Vpc.fromVpcAttributes` to supply subnet IDs explicitly.

## Assets

There is no bootstrap stack. The first file asset in a stack creates an S3 bucket in that same stack, and
each asset becomes an `aws_s3_object` whose key is the content hash. Docker image assets create an ECR
repository, and the Terraform Docker provider builds and pushes the image, so apply needs Docker.

```ts
const code = aws.compute.Code.fromAsset("lambda"); // directory (zipped at synth) or .zip file
```

- A relative path resolves from the working directory. The path must exist at synth, and you must build the
  code first. New content gives a new hash and key, which updates the function.
- `Code.fromInline` zips the string into an `index.<ext>` file with the Terraform archive provider. The
  handler file must be `index`.
- `NodejsFunction` bundles `entry` with a locally installed `esbuild`, else in Docker. It needs a lock
  file, found from the working directory or set in `depsLockFilePath`.
- To upload files to a bucket (`BucketDeployment`), pass `sources: "./site"` to `Bucket` or call
  `bucket.addSource({ path, prefix })`. If the bucket is also `versioned`, read `stack.timeProvider` once
  (`void stack.timeProvider;`), or synth fails for a missing `time` provider.

**Trap:** the asset bucket is named `<gridUUID>-<account>-<region>`. Two stacks with the same `gridUUID`,
account and region that both have file assets each declare that same bucket, so they conflict on deploy.
Image assets have the same problem: the ECR repository is named `<gridUUID>-assets`.
Give each stack its own `gridUUID`, or share an existing bucket:

```ts
new aws.AwsStack(app, "worker-dev", {
  gridUUID: "myapp-dev",
  providerConfig: { region: "us-east-1" },
  assetOptions: { bucketName: "my-existing-assets-bucket" }, // repositoryName for images
});
```

## IAM and grants

These work as in AWS CDK: `table.grantReadWriteData(fn)`, `bucket.grantRead(fn)`,
`queue.grantSendMessages(fn)`, `topic.grantPublish(fn)`, `key.grantDecrypt(fn)`, `fn.grantInvoke(x)`,
`fn.addToRolePolicy(statement)`, `role.addToPolicy(statement)`, `Grant`, and principals such as
`ServicePrincipal`. A grant adds statements to the role's default policy.

Differences:

```ts
const statement = new aws.iam.PolicyStatement({
  actions: ["s3:GetObject"],
  resources: [bucket.arnForObjects("*")],
  condition: [ // array of { test, variable, values }, not a nested object
    { test: "StringEquals", variable: "aws:PrincipalOrgID", values: ["o-example"] },
  ],
});
// The AWS CDK shape of a condition is accepted here:
statement.addConditionObject("StringEquals", { "aws:PrincipalOrgID": "o-example" });

// PolicyDocument is a construct: scope, id, and "statement" (singular)
const readDoc = new aws.iam.PolicyDocument(stack, "ReadDoc", { statement: [statement] });

new aws.iam.Role(stack, "Reader", {
  assumedBy: new aws.iam.ServicePrincipal("ec2.amazonaws.com"),
  inlinePolicies: { read: readDoc },
  managedPolicies: [
    // takes scope and id before the policy name
    aws.iam.ManagedPolicy.fromAwsManagedPolicyName(stack, "SsmCore", "AmazonSSMManagedInstanceCore"),
  ],
});
```

Policies render as `aws_iam_policy_document` data sources, so tests see Terraform keys (`actions`,
`condition`), not JSON policy keys (`Action`, `Condition`).

## Escape hatches

`node.defaultChild` is the main Terraform resource of an L2. It is a class from `@cdktn/provider-aws`,
where each resource is a camelCase namespace: `aws_dynamodb_table` is `dynamodbTable.DynamodbTable`.

```ts
import { dynamodbTable, cognitoUserPool } from "@cdktn/provider-aws";

const table = new aws.storage.Table(stack, "Items", {
  partitionKey: { name: "pk", type: aws.storage.AttributeType.STRING },
  billingMode: aws.storage.BillingMode.PAY_PER_REQUEST,
});
const cfnTable = table.node.defaultChild as dynamodbTable.DynamodbTable;
cfnTable.tableClass = "STANDARD_INFREQUENT_ACCESS";           // typed: camelCase
cfnTable.addOverride("tags.owner", "platform");               // raw: Terraform snake_case path

// No L2? Use the provider resource in the same stack.
const users = new cognitoUserPool.CognitoUserPool(stack, "Users", {
  name: `${stack.gridUUID}-users`,
});
new TerraformOutput(stack, "UserPoolArn", { value: users.arn });
```

- There is no `addPropertyOverride`. `addOverride` paths start at the resource arguments, with no
  `Properties.` prefix, and use Terraform names, not CloudFormation names.
- The stack creates its AWS provider on first use by an L2. If a stack has **only** raw resources, read
  `stack.provider` once (`void stack.provider;`), or synth fails with "resources without a matching provider".
- Raw resources get no generated name and no grid tags.
- To use grants on a raw resource, wrap its ARN: `aws.notify.Queue.fromQueueArn(stack, "Q", raw.arn)`.
- For ordering, use `construct.node.addDependency(other)`. Do not pass an L2 in `dependsOn`: reading `fqn`
  on an L2 throws.

## Known gaps

No L2 for these modules. Use `@cdktn/provider-aws` resources:

- Data: `aws-rds`, `aws-elasticache` and `aws-docdb` clusters, `aws-neptune`, `aws-redshift`, `aws-efs`,
  `aws-opensearchservice`, `aws-kinesisfirehose`, `aws-glue`, `aws-athena`, `aws-backup`
- Application: `aws-cognito`, `aws-apigatewayv2` (HTTP and WebSocket APIs), `aws-appsync`, `aws-scheduler`,
  `aws-pipes`, `aws-ses`, `aws-eks`, `aws-ecs-patterns`
- Delivery and security: `aws-codebuild`, `aws-codepipeline`, `aws-codedeploy`, `aws-wafv2`, `aws-synthetics`

Missing inside modules that do exist:

- Core: `NestedStack`, `CfnInclude`, `SecretValue`, `AwsCustomResource`, the `custom-resources` `Provider`
- Lambda: `LayerVersion` (`layers` takes ARN strings), `Version` and `currentVersion`, the props `logGroup`,
  `ephemeralStorageSize`, `filesystem`, `snapStart` and `deadLetterTopic`
- Lambda event sources: only `SqsEventSource` and `S3EventSource`. For DynamoDB or Kinesis streams use
  `fn.addEventSourceMapping(id, { eventSourceArn, startingPosition })` and grant stream read access. For SNS
  use `aws.notify.subscriptions.LambdaSubscription`.
- Step Functions tasks: Lambda, SQS, EventBridge, Batch, HTTP, activities and nested executions. For others
  use `aws.compute.tasks.CallAwsService`.
- EventBridge targets: Lambda, SQS, SNS, event bus, state machine and log group only
- DynamoDB: `TableV2`. S3: `BlockPublicAccess` and SNS notification destinations.
- CloudFront: WAF association, access logs, origin groups, custom cache and origin request policies
- Secrets Manager: `SecretRotation` and `HostedRotation` exist but throw
