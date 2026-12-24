// Service-named aliases of the types exported by the category namespaces
// (compute, storage, notify, edge, encryption, cloudwatch). Names follow the
// aws-cdk-lib module names without the `aws_` prefix.
//
// The aliases exist for TypeScript/JavaScript only: jsii rejects a type that is
// exported by two submodules (JSII3003). "../index.ts" must re-export each alias
// by name (`export { ecr } from "./service-aliases"`), which jsii does not model
// as a submodule. `export * as` there fails the jsii compile.
//
// The category modules import each other in cycles that only resolve in the load
// order of their index files. Alias modules must not load an implementation file
// themselves: use `export type *` for its types and re-export its classes, enums
// and functions by name from the category index.
export * as apigateway from "./apigateway";
export * as applicationautoscaling from "./applicationautoscaling";
export * as certificatemanager from "./certificatemanager";
export * as cloudfront from "./cloudfront";
export * as codestarnotifications from "./codestarnotifications";
export * as dynamodb from "./dynamodb";
export * as ec2 from "./ec2";
export * as ecr from "./ecr";
export * as ecr_assets from "./ecr_assets";
export * as elasticloadbalancing from "./elasticloadbalancing";
export * as elasticloadbalancingv2 from "./elasticloadbalancingv2";
export * as events from "./events";
export * as kinesis from "./kinesis";
export * as kms from "./kms";
export * as lambda from "./lambda";
export * as lambda_nodejs from "./lambda_nodejs";
export * as logs from "./logs";
export * as route53 from "./route53";
export * as s3 from "./s3";
export * as s3_assets from "./s3_assets";
export * as secretsmanager from "./secretsmanager";
export * as sns from "./sns";
export * as sqs from "./sqs";
export * as ssm from "./ssm";
export * as stepfunctions from "./stepfunctions";
export {
  autoscaling,
  autoscalingcommon as autoscaling_common,
  batch,
  alpha as ec2_alpha,
  ecs,
  lbtargets as elasticloadbalancingv2_targets,
  destinations as lambda_destinations,
  sources as lambda_event_sources,
  tasks as stepfunctions_tasks,
} from "../compute";
export {
  actions as cloudwatch_actions,
  destinations as logs_destinations,
} from "../cloudwatch";
export { cloudmap as servicediscovery } from "../edge";
export {
  subscriptions as sns_subscriptions,
  targets as events_targets,
} from "../notify";
export { targets as s3_notifications } from "../storage";
