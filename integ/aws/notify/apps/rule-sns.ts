// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/%40aws-cdk-testing/framework-integ/test/aws-events-targets/test/sns/integ.sns-event-rule-target.ts
// EventBridge rule -> SNS topic (targets.SnsTopic) -> SQS subscription
import { App, LocalBackend } from "cdktn";
import { aws, Duration } from "../../../../src";

const environmentName = process.env.ENVIRONMENT_NAME ?? "test";
const region = process.env.AWS_REGION ?? "us-east-1";
const outdir = process.env.OUT_DIR ?? "cdktf.out";
const stackName = process.env.STACK_NAME ?? "rule-sns";

class RuleToSnsStack extends aws.AwsStack {
  constructor(scope: App, id: string, props: aws.AwsStackProps) {
    super(scope, id, props);
    const topic = new aws.notify.Topic(this, "MyTopic", {
      registerOutputs: true,
      outputName: "my_topic",
    });
    const queue = new aws.notify.Queue(this, "MyQueue", {
      registerOutputs: true,
      outputName: "my_queue",
    });
    topic.addSubscription(
      new aws.notify.subscriptions.SqsSubscription(queue, {
        rawMessageDelivery: true,
      }),
    );

    const dlq = new aws.notify.Queue(this, "DeadLetterQueue");
    const rule = new aws.notify.Rule(this, "MyRule", {
      eventPattern: {
        source: ["tcons-integ"],
        detailType: ["tcons-integ-sns-target"],
      },
    });
    rule.addTarget(
      new aws.notify.targets.SnsTopic(topic, {
        message: aws.notify.RuleTargetInput.fromEventPath("$.detail"),
        deadLetterQueue: dlq,
        maxEventAge: Duration.hours(2),
        retryAttempts: 2,
      }),
    );
  }
}

const app = new App({
  outdir,
});
const stack = new RuleToSnsStack(app, stackName, {
  gridUUID: "g12345678-1234",
  environmentName,
  providerConfig: {
    region,
  },
});
new LocalBackend(stack, {
  path: `${stackName}.tfstate`,
});
app.synth();
