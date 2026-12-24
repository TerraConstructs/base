// core
// export * from "./tag-aspect";
// export * from "./tag-manager";
export * from "./arn";
export * from "./aws-construct";
export * from "./aws-stack";
export * from "./aws-tags";
export * from "./aws-asset-manager";
export * from "./log-retention";
export * from "./custom-resource";
export * from "./custom-resource-provider-shared";
export * from "./custom-resource-provider-base";
export * from "./custom-resource-provider";
// NOTE: "./custom-resource-provider-runtime" (determineLatestNodeRuntimeName)
// is intentionally not exported.
export * from "./environment-aware";
// NOTE: This is note exported on purpose for JSII compatibility.
// export * from "./partition";

// core JSII compatible generated interfaces
export * from "./provider-config.generated";
export * from "./cfncompat-provider-config.generated";

// classes
export * as iam from "./iam";
export * as encryption from "./encryption";
export * as compute from "./compute";
export * as network from "./network";
export * as storage from "./storage";
export * as notify from "./notify";
export * as edge from "./edge";
export * as cloudwatch from "./cloudwatch";

// Service-named aliases, for example `aws.apigateway.RestApi` for
// `aws.compute.RestApi`. Keep the named-specifier form and keep this after the
// category namespaces; see "./service-aliases/index.ts".
export {
  apigateway,
  applicationautoscaling,
  autoscaling,
  autoscaling_common,
  batch,
  certificatemanager,
  cloudfront,
  cloudwatch_actions,
  codestarnotifications,
  dynamodb,
  ec2,
  ec2_alpha,
  ecr,
  ecr_assets,
  ecs,
  elasticloadbalancing,
  elasticloadbalancingv2,
  elasticloadbalancingv2_targets,
  events,
  events_targets,
  kinesis,
  kms,
  lambda,
  lambda_destinations,
  lambda_event_sources,
  lambda_nodejs,
  logs,
  logs_destinations,
  route53,
  s3,
  s3_assets,
  s3_notifications,
  secretsmanager,
  servicediscovery,
  sns,
  sns_subscriptions,
  sqs,
  ssm,
  stepfunctions,
  stepfunctions_tasks,
} from "./service-aliases";
