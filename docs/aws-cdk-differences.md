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
<!-- src: src/index.ts, src/aws/index.ts, src/aws/*/index.ts, src/aws/compute/index-alpha.ts -->

There is one entry point and no module per service. AWS constructs are in namespaces under `aws`.

```ts
import { App, S3Backend, TerraformOutput } from "cdktn";
import { Construct } from "constructs";
import { aws, Duration, Size } from "terraconstructs";
import compute = aws.compute; // optional alias; carries types and values
```

`compute` is a catch-all. If a service is not obviously storage, messaging, DNS/CDN, IAM, KMS or
monitoring, look there first.

| aws-cdk-lib module | terraconstructs namespace |
| --- | --- |
| core: `Stack`, `Tags`, `Arn`, `CustomResource` | `aws.AwsStack`, `aws.Tags`, `aws.Arn`, `aws.CustomResource` |
| core: `Duration`, `Size`, `Fn` | top level of `terraconstructs` |
| `aws-lambda`, `aws-lambda-nodejs` | `aws.compute` (`LambdaFunction`, `NodejsFunction`) |
| `aws-lambda-event-sources`, `aws-lambda-destinations` | `aws.compute.sources`, `aws.compute.destinations` |
| `aws-apigateway` (REST) | `aws.compute` (`RestApi`, `LambdaRestApi`, `SpecRestApi`) |
| `aws-ec2` | `aws.compute` (`Vpc`, `SecurityGroup`, `Instance`) |
| `@aws-cdk/aws-ec2-alpha` (`VpcV2`) | `aws.compute.alpha` |
| `aws-elasticloadbalancingv2`, its targets | `aws.compute`, `aws.compute.lbtargets` |
| `aws-autoscaling`, `aws-applicationautoscaling` | `aws.compute.autoscaling`, `aws.compute` |
| `aws-ecs`, `aws-batch` | `aws.compute.ecs`, `aws.compute.batch` |
| `aws-stepfunctions`, `aws-stepfunctions-tasks` | `aws.compute`, `aws.compute.tasks` |
| `aws-s3`, `aws-dynamodb`, `aws-ecr`, `aws-ssm` parameters | `aws.storage` |
| `aws-s3-assets`, `aws-ecr-assets`, `aws-s3-notifications` | `aws.storage.assets` (both), `aws.storage.targets` |
| `aws-sqs`, `aws-sns`, `aws-events`, `aws-kinesis` | `aws.notify` |
| `aws-sns-subscriptions`, `aws-events-targets` | `aws.notify.subscriptions`, `aws.notify.targets` |
| `aws-cloudwatch`, `aws-logs` | `aws.cloudwatch` |
| `aws-cloudwatch-actions`, `aws-logs-destinations` | `aws.cloudwatch.actions`, `aws.cloudwatch.destinations` |
| `aws-iam` | `aws.iam` |
| `aws-kms`, `aws-secretsmanager` | `aws.encryption` |
| `aws-cloudfront`, `aws-cloudfront-origins`, `aws-route53`, `aws-certificatemanager` | `aws.edge` |
| `aws-servicediscovery` | `aws.edge.cloudmap` |

Renames and name traps:

- `lambda.Function` is `aws.compute.LambdaFunction`. `aws.edge.Function` is a CloudFront Function.
- `route53.HostedZone` is `aws.edge.DnsZone`. `acm.Certificate` is `aws.edge.PublicCertificate`.
- `logs.RetentionDays` is `aws.RetentionDays`, not in `aws.cloudwatch`.
- `aws.compute.Resource` is an API Gateway resource. `aws.compute.Alias` is a Lambda alias.
  `aws.encryption.Alias` is a KMS alias.
- `aws.notify.Schedule` is for EventBridge rules. `aws.compute.Schedule` is for application auto scaling.
- `aws.network` is a legacy namespace. Use `aws.compute.Vpc` for new code.

## App and stack setup
<!-- src: src/stack-base.ts, src/aws/aws-stack.ts, src/aws/log-retention.ts, src/construct-base.ts, integ/aws/compute/apps/apigw.lambda.ts, node_modules/cdktn/lib/app.d.ts, node_modules/cdktn/lib/terraform-stack.js -->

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
<!-- src: cdktn-cli 0.25.3, bundle/templates/typescript/help and cdktf.json (outside this repo) -->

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
<!-- src: src/private/unique-resource-name.ts, src/aws/storage/bucket.ts, src/aws/storage/table.ts, src/aws/notify/queue.ts, src/aws/notify/topic.ts, src/aws/notify/event-bus.ts, src/aws/compute/function.ts, src/aws/compute/restapi.ts, src/aws/iam/role.ts, src/aws/encryption/secret.ts, src/aws/storage/ecr-repository.ts -->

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
<!-- src: node_modules/cdktn/lib/terraform-element.js, node_modules/cdktn/lib/private/unique.js, node_modules/cdktn/lib/terraform-stack.d.ts, node_modules/cdktn/lib/terraform-resource.d.ts -->

The logical id is the construct path below the stack joined with `_`, plus a hash: `Jobs` gives
`aws_sqs_queue.Jobs_<hash>`. As in AWS CDK, a changed construct id or parent replaces the resource.

`overrideLogicalId()` exists on the underlying resource, but for most L2s it has **no effect and gives no
error**, because the L2 constructor has already fixed the id. To keep a resource when its path changes,
call `moveFromId("aws_sqs_queue.OldId")` on the underlying resource. To adopt an existing resource, call
`importFrom(id)` on it.

### RemovalPolicy
<!-- src: src/construct-base.ts, src/aws/storage/bucket.ts, src/aws/storage/table.ts, src/aws/encryption/secret.ts, src/aws/encryption/key.ts, src/aws/cloudwatch/log-group.ts, src/aws/storage/ecr-repository.ts, src/aws/iam/role.ts; checked by synth -->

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
<!-- src: src/terra-func.ts, src/stack-base.ts, src/construct-base.ts, src/aws/aws-tags.ts, node_modules/cdktn/lib/tokens/lazy.d.ts -->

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
<!-- src: node_modules/cdktn/lib/app.js, node_modules/cdktn/lib/terraform-stack.js, src/terra-func.ts, src/aws/compute/vpc.ts; checked by synth -->

Pass a construct or attribute from one stack to another in the same app, as in AWS CDK. Synth adds an
output to the producer, a `terraform_remote_state` data source to the consumer and a stack dependency.
The consumer reads the producer's backend, so both must reach that state. Circular references fail synth.

- `Fn.importValue(scope, id)` does **not** read another stack. It declares a Terraform input variable that
  you must supply.
- `from*` imports (`Table.fromTableName`, `Queue.fromQueueArn`, ...) work as in AWS CDK.
- `Vpc.fromLookup` creates a data source resolved at plan time. There is no `cdk.context.json`, and values
  such as `vpc.vpcCidrBlock` are tokens at synth.

## Assets
<!-- src: src/aws/aws-asset-manager.ts, src/asset-staging.ts, src/aws/storage/assets/s3.ts, src/aws/compute/code.ts, src/aws/compute/function-nodejs/function.ts, src/aws/compute/function-nodejs/bundling.ts, src/aws/storage/bucket-source.ts; checked by synth -->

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
<!-- src: src/aws/iam/grant.ts, src/aws/iam/policy-statement.ts, src/aws/iam/policy-statement-props.generated.ts, src/aws/iam/policy-document.ts, src/aws/iam/managed-policy.ts, src/aws/iam/role.ts, src/aws/iam/policy.ts -->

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
<!-- src: node_modules/cdktn/lib/terraform-element.js, node_modules/cdktn/lib/terraform-resource.d.ts, src/construct-base.ts; checked by synth -->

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
<!-- src: exported classes under src/aws; src/aws/compute/function.ts, src/aws/compute/event-sources, src/aws/edge/distribution.ts, src/aws/storage/bucket-notifications.ts, src/aws/encryption/secret-rotation.ts, src/aws/encryption/rotation-schedule.ts, src/aws/notify/targets/index.ts, src/aws/compute/tasks/index.ts -->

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
