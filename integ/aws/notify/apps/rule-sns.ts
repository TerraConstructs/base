// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/%40aws-cdk-testing/framework-integ/test/aws-events-targets/test/sns/integ.sns-event-rule-target.ts
// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/%40aws-cdk-testing/framework-integ/test/aws-events-targets/test/sns/integ.sns-event-rule-target-custom-role.ts
// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/%40aws-cdk-testing/framework-integ/test/aws-events-targets/test/sns/integ.sns-event-rule-target-role-enabled.ts
//
// The three upstream integ tests in one stack: a rule triggers an SNS topic,
// and the topic is connected to a queue. Each case has its own rule, topic and
// queue, so each authorization path is validated on its own:
// - policy: topic resource policy (default)
// - custom-role: a custom role is passed to the target
// - role-enabled: authorizeUsingRole creates the events role
// - encrypted (TERRACONSTRUCTS-SPECIFIC): topic policy on a KMS encrypted topic,
//   the key policy must allow EventBridge without source conditions
//
// TERRACONSTRUCTS DEVIATION: the rules match a custom event pattern instead of
// running every minute, so terratest can put an event and assert that it is
// delivered (upstream only deploys). The target also sets the input to
// `$.detail`, and the subscription uses raw message delivery, so the queue
// receives the event detail as is.
import { App, LocalBackend } from "cdktn";
import { Construct } from "constructs";
import { aws, Duration } from "../../../../src";

const environmentName = process.env.ENVIRONMENT_NAME ?? "test";
const region = process.env.AWS_REGION ?? "us-east-1";
const outdir = process.env.OUT_DIR ?? "cdktf.out";
const stackName = process.env.STACK_NAME ?? "rule-sns";

const EVENT_SOURCE = "tcons-integ";

class RuleToSnsStack extends aws.AwsStack {
  constructor(scope: App, id: string, props: aws.AwsStackProps) {
    super(scope, id, props);

    // integ.sns-event-rule-target.ts
    this.addCase("policy", {});

    // integ.sns-event-rule-target-custom-role.ts
    const role = new aws.iam.Role(this, "MyRole", {
      assumedBy: new aws.iam.ServicePrincipal("events.amazonaws.com"),
    });
    this.addCase("custom-role", { role });

    // integ.sns-event-rule-target-role-enabled.ts
    this.addCase("role-enabled", { authorizeUsingRole: true });

    // TERRACONSTRUCTS-SPECIFIC: EventBridge to an encrypted topic
    const masterKey = new aws.encryption.Key(this, "Key", {
      pendingWindow: Duration.days(7),
    });
    this.addCase("encrypted", {}, masterKey);
  }

  private addCase(
    name: string,
    props: Pick<
      aws.notify.targets.SnsTopicProps,
      "role" | "authorizeUsingRole"
    >,
    masterKey?: aws.encryption.IKey,
  ) {
    const scope = new Construct(this, name);
    const topic = new aws.notify.Topic(scope, "MyTopic", { masterKey });
    const queue = new aws.notify.Queue(scope, "MyQueue", {
      registerOutputs: true,
      outputName: `${name.replace(/-/g, "_")}_queue`,
    });
    topic.addSubscription(
      new aws.notify.subscriptions.SqsSubscription(queue, {
        rawMessageDelivery: true,
      }),
    );
    const deadLetterQueue = new aws.notify.Queue(scope, "MyDeadLetterQueue");
    const rule = new aws.notify.Rule(scope, "MyRule", {
      eventPattern: {
        source: [EVENT_SOURCE],
        detailType: [`tcons-integ-sns-target-${name}`],
      },
    });
    rule.addTarget(
      new aws.notify.targets.SnsTopic(topic, {
        ...props,
        message: aws.notify.RuleTargetInput.fromEventPath("$.detail"),
        deadLetterQueue,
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
