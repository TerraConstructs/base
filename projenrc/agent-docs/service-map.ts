/**
 * Hand-maintained data behind `llms.txt`. The generator derives everything
 * else from the jsii assembly and the source files.
 */

/** Label for library-wide types that do not belong to an AWS service. */
export const CORE = "Core";

/**
 * Upstream AWS CDK module (without an `-alpha` suffix) -> service label.
 *
 * Source files ported from AWS CDK link the upstream file in a comment, and
 * the module in the first such link decides the service.
 */
export const UPSTREAM_MODULE_SERVICE: Readonly<Record<string, string>> = {
  "aws-apigateway": "API Gateway",
  "aws-applicationautoscaling": "Application Auto Scaling",
  "aws-autoscaling": "EC2 Auto Scaling",
  "aws-autoscaling-common": "EC2 Auto Scaling",
  "aws-batch": "Batch",
  "aws-certificatemanager": "Certificate Manager (ACM)",
  "aws-cloudfront": "CloudFront",
  "aws-cloudwatch": "CloudWatch",
  "aws-cloudwatch-actions": "CloudWatch",
  "aws-codestarnotifications": "CodeStar Notifications",
  "aws-dynamodb": "DynamoDB",
  "aws-ec2": "EC2 and VPC",
  "aws-ecr": "ECR",
  "aws-ecr-assets": "ECR",
  "aws-ecs": "ECS and Fargate",
  "aws-elasticloadbalancing": "Elastic Load Balancing",
  "aws-elasticloadbalancingv2": "Elastic Load Balancing",
  "aws-elasticloadbalancingv2-targets": "Elastic Load Balancing",
  "aws-events": "EventBridge",
  "aws-events-targets": "EventBridge",
  "aws-iam": "IAM",
  "aws-kinesis": "Kinesis Data Streams",
  "aws-kms": "KMS",
  "aws-lambda": "Lambda",
  "aws-lambda-event-sources": "Lambda",
  "aws-logs": "CloudWatch Logs",
  "aws-logs-destinations": "CloudWatch Logs",
  "aws-route53": "Route 53",
  "aws-s3": "S3",
  "aws-s3-assets": "S3",
  "aws-secretsmanager": "Secrets Manager",
  "aws-servicediscovery": "Cloud Map",
  "aws-sns": "SNS",
  "aws-sns-subscriptions": "SNS",
  "aws-sqs": "SQS",
  "aws-ssm": "Systems Manager Parameter Store",
  "aws-stepfunctions": "Step Functions",
  "aws-stepfunctions-tasks": "Step Functions",
};

/**
 * Source path prefix -> service label, for files without an upstream link.
 *
 * The first matching prefix wins, and a match overrides the upstream link.
 * Add an entry here when the generator reports a class without a service.
 */
export const PATH_SERVICE: ReadonlyArray<readonly [string, string]> = [
  ["src/aws/cloudwatch/composite-alarm", "CloudWatch"],
  ["src/aws/cloudwatch/stats", "CloudWatch"],
  ["src/aws/cloudwatch/actions/", "CloudWatch"],
  ["src/aws/cloudwatch/log-destinations/", "CloudWatch Logs"],

  ["src/aws/compute/access-log", "API Gateway"],
  ["src/aws/compute/api-", "API Gateway"],
  ["src/aws/compute/authorizer", "API Gateway"],
  ["src/aws/compute/base-path-mapping", "API Gateway"],
  ["src/aws/compute/cors", "API Gateway"],
  ["src/aws/compute/deployment", "API Gateway"],
  ["src/aws/compute/gateway-response", "API Gateway"],
  ["src/aws/compute/integration", "API Gateway"],
  ["src/aws/compute/lambda-api", "API Gateway"],
  ["src/aws/compute/model", "API Gateway"],
  ["src/aws/compute/requestvalidator", "API Gateway"],
  ["src/aws/compute/resource", "API Gateway"],
  ["src/aws/compute/restapi", "API Gateway"],
  ["src/aws/compute/stage", "API Gateway"],
  ["src/aws/compute/vpc-link", "API Gateway"],

  ["src/aws/compute/auto-scaling/", "EC2 Auto Scaling"],

  ["src/aws/compute/code", "Lambda"],
  ["src/aws/compute/event-", "Lambda"],
  ["src/aws/compute/function", "Lambda"],
  ["src/aws/compute/runtime", "Lambda"],

  ["src/aws/compute/activity", "Step Functions"],
  ["src/aws/compute/state-machine", "Step Functions"],
  ["src/aws/compute/states/", "Step Functions"],
  ["src/aws/compute/tasks/", "Step Functions"],

  ["src/aws/edge/dns-", "Route 53"],
  ["src/aws/edge/key-value-store", "CloudFront"],
  ["src/aws/iam/", "IAM"],
  ["src/aws/network/", "EC2 and VPC"],

  ["src/aws/notify/queue-policy", "SQS"],
  ["src/aws/notify/sqs-", "SQS"],
  ["src/aws/notify/sns-", "SNS"],
  ["src/aws/notify/targets/", "EventBridge"],

  ["src/aws/storage/billing", "DynamoDB"],
  ["src/aws/storage/capacity", "DynamoDB"],
  ["src/aws/storage/encryption", "DynamoDB"],
  ["src/aws/storage/bucket", "S3"],
  ["src/aws/storage/notification-targets/", "S3"],
];

/** Extra guidance shown next to a namespace. Keys are import paths. */
export const NAMESPACE_NOTES: Readonly<Record<string, string>> = {
  "aws.cloudwatch.actions": "CloudWatch alarm actions",
  "aws.cloudwatch.destinations": "CloudWatch Logs subscription destinations",
  "aws.compute.alpha": "VPC v2 building blocks",
  "aws.compute.autoscalingcommon": "scaling interval helpers, no classes",
  "aws.compute.destinations": "Lambda async invocation destinations",
  "aws.compute.lbtargets": "load balancer targets",
  "aws.compute.sources": "Lambda event sources",
  "aws.compute.tasks": "Step Functions service integrations",
  "aws.network": "legacy networking, prefer `aws.compute.Vpc`",
  "aws.notify.subscriptions": "SNS topic subscriptions",
  "aws.notify.targets": "EventBridge rule targets",
  "aws.storage.targets": "S3 bucket notification destinations",
};

/**
 * Classes that are not constructs but that most programs need. Keys are import
 * paths. Every entry must exist in the assembly.
 */
export const ENTRY_POINTS: readonly string[] = [
  "Duration",
  "Size",
  "aws.Tags",
  "aws.cloudwatch.Metric",
  "aws.compute.Code",
  "aws.compute.Runtime",
  "aws.compute.LambdaIntegration",
  "aws.compute.DefinitionBody",
  "aws.compute.JsonPath",
  "aws.compute.InstanceType",
  "aws.compute.MachineImage",
  "aws.compute.Peer",
  "aws.compute.Port",
  "aws.compute.ecs.ContainerImage",
  "aws.compute.sources.SqsEventSource",
  "aws.edge.RecordTarget",
  "aws.edge.S3Origin",
  "aws.iam.PolicyStatement",
  "aws.iam.ServicePrincipal",
  "aws.notify.Schedule",
  "aws.notify.targets.LambdaFunction",
  "aws.storage.Billing",
];
