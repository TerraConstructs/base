// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/aws-cdk-lib/aws-events-targets/lib/sns.ts

import * as notify from "..";
import {
  addToDeadLetterQueueResourcePolicy,
  TargetBaseProps,
  bindBaseTargetConfig,
  singletonEventRole,
} from "./util";
import { ValidationError } from "../../../errors";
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

  /**
   * Specifies whether an IAM role should be used to publish to the topic
   *
   * @default - true if `role` is provided, false otherwise
   */
  readonly authorizeUsingRole?: boolean;

  /**
   * The IAM role to be used to publish to the topic
   *
   * @default - a new role will be created if `authorizeUsingRole` is true
   */
  readonly role?: iam.IRole;
}

/**
 * Use an SNS topic as a target for Amazon EventBridge rules.
 * If the topic is imported the required permissions to publish to that topic need to be set manually.
 *
 * TERRACONSTRUCTS DEVIATION: without role authorization, the topic policy
 * references the rule ARN, so a topic in another stack depends on the rule's
 * stack. If the topic key is imported,
 * its key policy must allow EventBridge manually.
 *
 * @example
 *   /// fixture=withRepoAndTopic
 *   // publish to an SNS topic every time code is committed
 *   // to a CodeCommit repository
 *   repository.onCommit('onCommit', { target: new targets.SnsTopic(topic) });
 *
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
  public bind(_rule: notify.IRule, _id?: string): notify.RuleTargetConfig {
    let role: iam.IRole | undefined;
    if (this.props.authorizeUsingRole ?? this.props.role) {
      // role-based authorization
      role = this.props.role ?? singletonEventRole(_rule);
      this.topic.grantPublish(role);
    } else {
      // role can't be passed when authorizeUsingRole is false
      if (this.props.role) {
        throw new ValidationError(
          "Cannot provide a role when authorizeUsingRole is false",
          _rule,
        );
      }
      // TERRACONSTRUCTS DEVIATION: upstream calls
      // `this.topic.grantPublish(new iam.ServicePrincipal("events.amazonaws.com"))`
      // which grants without condition (deduplicated automatically).
      // The topic policy statement is scoped to the rule with aws:SourceArn
      // (one statement per rule, sids assigned by TopicPolicy), see
      // https://github.com/TerraConstructs/base/issues/187.
      // The key grant stays unconditioned like upstream: source conditions in
      // the key policy are not supported for EventBridge-to-encrypted topics.
      // https://docs.aws.amazon.com/sns/latest/dg/sns-key-management.html#compatibility-with-aws-services
      this.topic.addToResourcePolicy(
        new iam.PolicyStatement({
          principals: [new iam.ServicePrincipal("events.amazonaws.com")],
          actions: ["sns:Publish"],
          resources: [this.topic.topicArn],
          condition: [
            {
              test: "ArnEquals",
              variable: "aws:SourceArn",
              values: [_rule.ruleArn],
            },
          ],
        }),
      );
      this.topic.masterKey?.grant(
        new iam.ServicePrincipal("events.amazonaws.com"),
        "kms:Decrypt",
        "kms:GenerateDataKey*",
      );
    }

    if (this.props.deadLetterQueue) {
      addToDeadLetterQueueResourcePolicy(_rule, this.props.deadLetterQueue);
    }

    return {
      ...bindBaseTargetConfig(this.props),
      arn: this.topic.topicArn,
      input: this.props.message,
      targetResource: this.topic,
      role,
    };
  }
}
