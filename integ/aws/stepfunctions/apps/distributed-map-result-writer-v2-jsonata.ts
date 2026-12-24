// https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.distribution-map-with-result-writer-v2-jsonata.ts
import { App, LocalBackend } from "cdktn";
import { aws } from "../../../../src";

const environmentName = process.env.ENVIRONMENT_NAME ?? "test";
const region = process.env.AWS_REGION ?? "us-east-1";
const outdir = process.env.OUT_DIR ?? "cdktf.out";
const stackName =
  process.env.STACK_NAME ?? "distributed-map-result-writer-v2-jsonata";

// The test uploads this file before it starts the execution
const CSV_KEY = "my-key.csv";

const app = new App({
  outdir,
});
const stack = new aws.AwsStack(app, stackName, {
  gridUUID: "g12345678-1234",
  environmentName,
  providerConfig: {
    region,
  },
});
new LocalBackend(stack, {
  path: `${stackName}.tfstate`,
});

const bucket = new aws.storage.Bucket(stack, "Bucket", {
  forceDestroy: true,
  registerOutputs: true,
  outputName: "bucket",
});

const distributedMap = aws.compute.DistributedMap.jsonata(
  stack,
  "DistributedMap",
  {
    itemReader: new aws.compute.S3CsvItemReader({
      bucket,
      key: CSV_KEY,
      csvHeaders: aws.compute.CsvHeaders.useFirstRow(),
    }),
    resultWriterV2: new aws.compute.ResultWriterV2({
      bucket,
      prefix: "my-prefix",
    }),
  },
);
distributedMap.itemProcessor(aws.compute.Pass.jsonata(stack, "Pass"), {
  mode: aws.compute.ProcessorMode.DISTRIBUTED,
  executionType: aws.compute.ProcessorType.STANDARD,
});

new aws.compute.StateMachine(stack, "StateMachine", {
  definitionBody: aws.compute.DefinitionBody.fromChainable(distributedMap),
  queryLanguage: aws.compute.QueryLanguage.JSONATA,
  registerOutputs: true,
  outputName: "state_machine",
});

app.synth();
