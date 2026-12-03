// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/aws-cdk-lib/aws-events-targets/lib/sns.ts

import * as notify from "..";
import {
  addToDeadLetterQueueResourcePolicy,
  bindBaseTargetConfig,
  TargetBaseProps,
} from "./util";
import { AwsStack } from "../../aws-stack";
import * as iam from "../../iam";

/**
 * Customize the SNS Topic Event Target
 */
export interface SnsTopicProps extends TargetBaseProps {
  /**
   * The message to send to the topic
   *
   * @default the entire EventBridge event
   */
  readonly message?: notify.RuleTargetInput;
}

/**
 * Use an SNS topic as a target for Amazon EventBridge rules.
 *
 * Adds a statement to the topic's resource policy that allows
 * `events.amazonaws.com` to publish, scoped to the rule with `aws:SourceArn`.
 * If the topic is encrypted with a KMS key, the key is also granted to
 * EventBridge.
 *
 * If the topic is imported, the topic policy cannot be modified and must be
 * configured to allow EventBridge to publish out of band.
 *
 * @example
 *   /// fixture=withRepoAndTopic
 *   // publish to an SNS topic every time code is committed
 *   // to a CodeCommit repository
 *   repository.onCommit('onCommit', { target: new targets.SnsTopic(topic) });
 *
 *   // publish to an SNS topic with a custom message
 *   repository.onCommit('onCommit', {
 *     target: new targets.SnsTopic(topic, {
 *       message: events.RuleTargetInput.fromText(`Got notified`),
 *     }),
 *   });
 */
export class SnsTopic implements notify.IRuleTarget {
  constructor(
    public readonly topic: notify.ITopic,
    private readonly props: SnsTopicProps = {},
  ) {}

  /**
   * Returns a RuleTarget that can be used to trigger this SNS topic as a
   * result from an EventBridge event.
   *
   * @see https://docs.aws.amazon.com/eventbridge/latest/userguide/resource-based-policies-eventbridge.html#sns-permissions
   */
  public bind(rule: notify.IRule, _id?: string): notify.RuleTargetConfig {
    // One statement per rule: the aws:SourceArn condition differs per rule,
    // so the sid must be unique for the topic policy to stay valid.
    this.topic.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: `AllowEventRule${AwsStack.uniqueId(rule.node)}`,
        principals: [new iam.ServicePrincipal("events.amazonaws.com")],
        effect: iam.Effect.ALLOW,
        actions: ["sns:Publish"],
        resources: [this.topic.topicArn],
        condition: [
          {
            test: "ArnEquals",
            variable: "aws:SourceArn",
            values: [rule.ruleArn],
          },
        ],
      }),
    );

    // EventBridge needs access to the key to publish to an encrypted topic.
    // Restrict to the account only (like the SqsQueue target) to keep the key
    // policy free of references to individual rules.
    // https://docs.aws.amazon.com/sns/latest/dg/sns-key-management.html#compatibility-with-aws-services
    this.topic.masterKey?.grant(
      new iam.ServicePrincipal("events.amazonaws.com", {
        conditions: [
          {
            test: "StringEquals",
            variable: "aws:SourceAccount",
            values: [rule.env.account],
          },
        ],
      }),
      "kms:Decrypt",
      "kms:GenerateDataKey*",
    );

    if (this.props.deadLetterQueue) {
      addToDeadLetterQueueResourcePolicy(rule, this.props.deadLetterQueue);
    }

    return {
      ...bindBaseTargetConfig(this.props),
      arn: this.topic.topicArn,
      input: this.props.message,
      targetResource: this.topic,
    };
  }
}
