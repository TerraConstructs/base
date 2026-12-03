// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/aws-cdk-lib/aws-events-targets/test/sns/sns.test.ts

import {
  cloudwatchEventTarget,
  dataAwsIamPolicyDocument,
  snsTopicPolicy,
  sqsQueuePolicy,
} from "@cdktn/provider-aws";
import "cdktn/lib/testing/adapters/jest";
import { AwsStack } from "../../../../src/aws/aws-stack";
import * as encryption from "../../../../src/aws/encryption";
import * as notify from "../../../../src/aws/notify";
import * as targets from "../../../../src/aws/notify/targets";
import { Duration } from "../../../../src/duration";
import { Template } from "../../../assertions";

function publishStatement(ruleArn: string, sid: string) {
  return {
    actions: ["sns:Publish"],
    condition: [
      {
        test: "ArnEquals",
        values: [ruleArn],
        variable: "aws:SourceArn",
      },
    ],
    effect: "Allow",
    principals: [
      {
        identifiers: [
          "${data.aws_service_principal.aws_svcp_default_region_events.name}",
        ],
        type: "Service",
      },
    ],
    resources: ["${aws_sns_topic.MyTopic_86869434.arn}"],
    sid,
  };
}

test("sns topic as an event rule target", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topic));

  // THEN
  const template = Template.synth(stack);
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      rule: "${aws_cloudwatch_event_rule.MyRule_A44AB831.name}",
    },
  );
  template.toHaveResourceWithProperties(snsTopicPolicy.SnsTopicPolicy, {
    arn: stack.resolve(topic.topicArn),
  });
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        publishStatement(
          "${aws_cloudwatch_event_rule.MyRule_A44AB831.arn}",
          "AllowEventRuleMyRule",
        ),
      ],
    },
  );
});

test("multiple uses of a topic as a target results in a statement per rule", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");

  // WHEN
  for (let i = 0; i < 2; ++i) {
    const rule = new notify.Rule(stack, `Rule${i}`, {
      schedule: notify.Schedule.rate(Duration.hours(1)),
    });
    rule.addTarget(new targets.SnsTopic(topic));
  }

  // THEN
  const template = Template.synth(stack);
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        publishStatement(
          "${aws_cloudwatch_event_rule.Rule0_71281D88.arn}",
          "AllowEventRuleRule0",
        ),
        publishStatement(
          "${aws_cloudwatch_event_rule.Rule1_36483A30.arn}",
          "AllowEventRuleRule1",
        ),
      ],
    },
  );
});

test("with a custom message", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(
    new targets.SnsTopic(topic, {
      message: notify.RuleTargetInput.fromText("Hello, world!"),
    }),
  );

  // THEN
  Template.synth(stack).toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      input: '"Hello, world!"',
    },
  );
});

test("specifying retry policy and dead letter queue", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const dlq = new notify.Queue(stack, "DeadLetterQueue");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(
    new targets.SnsTopic(topic, {
      deadLetterQueue: dlq,
      maxEventAge: Duration.hours(2),
      retryAttempts: 2,
    }),
  );

  // THEN
  const template = Template.synth(stack);
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      dead_letter_config: {
        arn: stack.resolve(dlq.queueArn),
      },
      retry_policy: {
        maximum_event_age_in_seconds: 7200,
        maximum_retry_attempts: 2,
      },
    },
  );
  template.toHaveResourceWithProperties(sqsQueuePolicy.SqsQueuePolicy, {
    queue_url: stack.resolve(dlq.queueUrl),
  });
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        {
          actions: ["sqs:SendMessage"],
          condition: [
            {
              test: "ArnEquals",
              values: ["${aws_cloudwatch_event_rule.MyRule_A44AB831.arn}"],
              variable: "aws:SourceArn",
            },
          ],
          effect: "Allow",
          principals: [
            {
              identifiers: [
                "${data.aws_service_principal.aws_svcp_default_region_events.name}",
              ],
              type: "Service",
            },
          ],
          resources: [stack.resolve(dlq.queueArn)],
          sid: "AllowEventRuleMyRule",
        },
      ],
    },
  );
});

test("encrypted topic grants EventBridge access to the key", () => {
  // GIVEN
  const stack = new AwsStack();
  const key = new encryption.Key(stack, "Key");
  const topic = new notify.Topic(stack, "MyTopic", { masterKey: key });
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topic));

  // THEN
  const template = Template.synth(stack);
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: expect.arrayContaining([
        expect.objectContaining({
          actions: ["kms:Decrypt", "kms:GenerateDataKey*"],
          condition: [
            {
              test: "StringEquals",
              values: [stack.resolve(stack.account)],
              variable: "aws:SourceAccount",
            },
          ],
          effect: "Allow",
          principals: [
            {
              identifiers: [
                "${data.aws_service_principal.aws_svcp_default_region_events.name}",
              ],
              type: "Service",
            },
          ],
        }),
      ]),
    },
  );
});

test("imported topic adds no topic policy", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = notify.Topic.fromTopicArn(
    stack,
    "Imported",
    "arn:aws:sns:us-east-1:123456789012:my-topic",
  );
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topic));

  // THEN
  const template = Template.synth(stack);
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: "arn:aws:sns:us-east-1:123456789012:my-topic",
    },
  );
  template.not.toHaveResource(snsTopicPolicy.SnsTopicPolicy);
});
