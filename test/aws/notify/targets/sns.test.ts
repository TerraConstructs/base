// https://github.com/aws/aws-cdk/blob/v2.233.0/packages/aws-cdk-lib/aws-events-targets/test/sns/sns.test.ts

import {
  cloudwatchEventRule,
  cloudwatchEventTarget,
  dataAwsIamPolicyDocument,
  iamRole,
  iamRolePolicy,
  kmsKey,
  snsTopicPolicy,
  sqsQueuePolicy,
} from "@cdktn/provider-aws";
import "cdktn/lib/testing/adapters/jest";
import { AwsStack } from "../../../../src/aws/aws-stack";
import * as encryption from "../../../../src/aws/encryption";
import * as iam from "../../../../src/aws/iam";
import * as notify from "../../../../src/aws/notify";
import * as targets from "../../../../src/aws/notify/targets";
import { Duration } from "../../../../src/duration";
import { Template } from "../../../assertions";

const eventsPrincipal = [
  {
    identifiers: [
      "${data.aws_service_principal.aws_svcp_default_region_events.name}",
    ],
    type: "Service",
  },
];

const eventsAssumeRolePolicy = {
  statement: [
    {
      actions: ["sts:AssumeRole"],
      effect: "Allow",
      principals: eventsPrincipal,
    },
  ],
};

/**
 * TERRACONSTRUCTS DEVIATION: the topic policy statement for a rule. Upstream
 * grants `sns:Publish` once (Sid "0", no condition), TerraConstructs adds one
 * statement per rule, scoped with aws:SourceArn (sids assigned by TopicPolicy).
 */
function topicPolicyStatement(
  stack: AwsStack,
  topic: notify.ITopic,
  rule: notify.IRule,
  sid = "0",
) {
  return {
    sid,
    actions: ["sns:Publish"],
    condition: [
      {
        test: "ArnEquals",
        values: [stack.resolve(rule.ruleArn)],
        variable: "aws:SourceArn",
      },
    ],
    effect: "Allow",
    principals: eventsPrincipal,
    resources: [stack.resolve(topic.topicArn)],
  };
}

/** statements of the key policy of the (sole) KMS key in the stack */
function keyPolicyStatements(stack: AwsStack): any[] {
  const [key] = Object.values(
    Template.resourceObjects(stack, kmsKey.KmsKey),
  ) as any[];
  const docId = /^\$\{data\.aws_iam_policy_document\.(.+)\.json\}$/.exec(
    key.policy,
  )![1];
  return (
    Template.dataSourceObjects(
      stack,
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    ) as any
  )[docId].statement;
}

/** the role created by `authorizeUsingRole` (singletonEventRole) */
function eventsRole(rule: notify.Rule): iam.IRole {
  return rule.node.findChild("EventsRole") as iam.IRole;
}

/** the event rule target with the given target id */
function eventTarget(stack: AwsStack, targetId: string): any {
  return Object.values(
    Template.resourceObjects(
      stack,
      cloudwatchEventTarget.CloudwatchEventTarget,
    ),
  ).find((target: any) => target.target_id === targetId);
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
  template.toHaveResourceWithProperties(snsTopicPolicy.SnsTopicPolicy, {
    arn: stack.resolve(topic.topicArn),
  });
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [topicPolicyStatement(stack, topic, rule)],
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::SNS::TopicPolicy', {
  //   PolicyDocument: {
  //     Statement: [
  //       {
  //         Sid: '0',
  //         Action: 'sns:Publish',
  //         Effect: 'Allow',
  //         Principal: { Service: 'events.amazonaws.com' },
  //         Resource: { Ref: 'MyTopic86869434' },
  //       },
  //     ],
  //     Version: '2012-10-17',
  //   },
  //   Topics: [{ Ref: 'MyTopic86869434' }],
  // });

  template.toHaveResourceWithProperties(
    cloudwatchEventRule.CloudwatchEventRule,
    {
      schedule_expression: "rate(1 hour)",
      state: "ENABLED",
    },
  );
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      rule: stack.resolve(rule.ruleName),
      target_id: "Target0",
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
  //   ScheduleExpression: 'rate(1 hour)',
  //   State: 'ENABLED',
  //   Targets: [
  //     {
  //       Arn: { Ref: 'MyTopic86869434' },
  //       Id: 'Target0',
  //     },
  //   ],
  // });

  Template.resources(stack, iamRole.IamRole).toHaveLength(0); // no role created if not specified
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::IAM::Role', 0); // no role created if not specified
});

// TERRACONSTRUCTS DEVIATION: upstream expects a single policy statement
// (deduplicated). The statement here is scoped to each rule with
// aws:SourceArn, so there is one statement (sid "0".."4") per rule in the
// single topic policy.
test("multiple uses of a topic as a target results in a single policy statement", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const rules: notify.Rule[] = [];

  // WHEN
  for (let i = 0; i < 5; ++i) {
    const rule = new notify.Rule(stack, `Rule${i}`, {
      schedule: notify.Schedule.rate(Duration.hours(1)),
    });
    rule.addTarget(new targets.SnsTopic(topic));
    rules.push(rule);
  }

  // THEN
  Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(1);
  Template.synth(stack).toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: rules.map((rule, i) =>
        topicPolicyStatement(stack, topic, rule, `${i}`),
      ),
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::SNS::TopicPolicy', {
  //   PolicyDocument: {
  //     Statement: [
  //       {
  //         Action: 'sns:Publish',
  //         Effect: 'Allow',
  //         Principal: { Service: 'events.amazonaws.com' },
  //         Resource: { Ref: 'MyTopic86869434' },
  //         Sid: '0',
  //       },
  //     ],
  //     Version: '2012-10-17',
  //   },
  //   Topics: [{ Ref: 'MyTopic86869434' }],
  // });
});

test("dead letter queue is configured correctly", () => {
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const deadLetterQueue = new notify.Queue(stack, "MyDeadLetterQueue");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(
    new targets.SnsTopic(topic, {
      deadLetterQueue,
    }),
  );

  const template = Template.synth(stack);
  template.toHaveResourceWithProperties(
    cloudwatchEventRule.CloudwatchEventRule,
    {
      schedule_expression: "rate(1 hour)",
      state: "ENABLED",
    },
  );
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      target_id: "Target0",
      dead_letter_config: {
        arn: stack.resolve(deadLetterQueue.queueArn),
      },
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
  //   ScheduleExpression: 'rate(1 hour)',
  //   State: 'ENABLED',
  //   Targets: [
  //     {
  //       Arn: { Ref: 'MyTopic86869434' },
  //       Id: 'Target0',
  //       DeadLetterConfig: {
  //         Arn: {
  //           'Fn::GetAtt': [
  //             'MyDeadLetterQueueD997968A',
  //             'Arn',
  //           ],
  //         },
  //       },
  //     },
  //   ],
  // });
});

test("role is explicitly passed", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });
  const role = new iam.Role(stack, "MyRole", {
    assumedBy: new iam.ServicePrincipal("events.amazonaws.com"),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topic, { role }));

  // THEN
  const template = Template.synth(stack);
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      target_id: "Target0",
      role_arn: stack.resolve(role.roleArn),
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
  //   ScheduleExpression: 'rate(1 hour)',
  //   State: 'ENABLED',
  //   Targets: [
  //     {
  //       Arn: { Ref: 'MyTopic86869434' },
  //       Id: 'Target0',
  //       RoleArn: { 'Fn::GetAtt': ['MyRoleF48FFE04', 'Arn'] },
  //     },
  //   ],
  // });

  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    eventsAssumeRolePolicy,
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Role', {
  //   AssumeRolePolicyDocument: {
  //     Statement: [{
  //       Action: 'sts:AssumeRole',
  //       Effect: 'Allow',
  //       Principal: { Service: 'events.amazonaws.com' },
  //     }],
  //     Version: '2012-10-17',
  //   },
  // });

  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        {
          actions: ["sns:Publish"],
          effect: "Allow",
          resources: [stack.resolve(topic.topicArn)],
        },
      ],
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Policy', {
  //   PolicyDocument: {
  //     Statement: [{
  //       Action: 'sns:Publish',
  //       Effect: 'Allow',
  //       Resource: { Ref: 'MyTopic86869434' },
  //     }],
  //   },
  // });

  Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(0); // no topic policy needed
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::SNS::TopicPolicy', 0); // no topic policy needed
});

test("authorizeUsingRole is enabled", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topic, { authorizeUsingRole: true }));

  // THEN
  const template = Template.synth(stack);
  template.toHaveResourceWithProperties(
    cloudwatchEventTarget.CloudwatchEventTarget,
    {
      arn: stack.resolve(topic.topicArn),
      target_id: "Target0",
      role_arn: stack.resolve(eventsRole(rule).roleArn),
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
  //   ScheduleExpression: 'rate(1 hour)',
  //   State: 'ENABLED',
  //   Targets: [
  //     {
  //       Arn: { Ref: 'MyTopic86869434' },
  //       Id: 'Target0',
  //       RoleArn: { 'Fn::GetAtt': ['MyRuleEventsRoleF186CAE5', 'Arn'] },
  //     },
  //   ],
  // });

  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    eventsAssumeRolePolicy,
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Role', {
  //   AssumeRolePolicyDocument: {
  //     Statement: [{
  //       Action: 'sts:AssumeRole',
  //       Effect: 'Allow',
  //       Principal: { Service: 'events.amazonaws.com' },
  //     }],
  //     Version: '2012-10-17',
  //   },
  // });

  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        {
          actions: ["sns:Publish"],
          effect: "Allow",
          resources: [stack.resolve(topic.topicArn)],
        },
      ],
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Policy', {
  //   PolicyDocument: {
  //     Statement: [{
  //       Action: 'sns:Publish',
  //       Effect: 'Allow',
  //       Resource: { Ref: 'MyTopic86869434' },
  //     }],
  //   },
  // });

  Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(0); // no topic policy needed
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::SNS::TopicPolicy', 0); // no topic policy needed
});

test("error is thrown when authorizeUsingRole is false and role is provided", () => {
  // GIVEN
  const stack = new AwsStack();
  const topic = new notify.Topic(stack, "MyTopic");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });
  const role = new iam.Role(stack, "MyRole", {
    assumedBy: new iam.ServicePrincipal("events.amazonaws.com"),
  });

  // THEN
  expect(() => {
    // WHEN
    rule.addTarget(
      new targets.SnsTopic(topic, { role, authorizeUsingRole: false }),
    );
  }).toThrow(/Cannot provide a role when authorizeUsingRole is false/);
});

test("multiple topics as targets (using a role) for a single event rule results in a single role and policy", () => {
  // GIVEN
  const stack = new AwsStack();
  const topicA = new notify.Topic(stack, "MyTopicA");
  const topicB = new notify.Topic(stack, "MyTopicB");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topicA, { authorizeUsingRole: true }));
  rule.addTarget(new targets.SnsTopic(topicB, { authorizeUsingRole: true }));

  // THEN
  const roleArn = stack.resolve(eventsRole(rule).roleArn);
  expect(eventTarget(stack, "Target0")).toMatchObject({
    arn: stack.resolve(topicA.topicArn),
    role_arn: roleArn,
  });
  expect(eventTarget(stack, "Target1")).toMatchObject({
    arn: stack.resolve(topicB.topicArn),
    role_arn: roleArn,
  });
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
  //   ScheduleExpression: 'rate(1 hour)',
  //   State: 'ENABLED',
  //   Targets: [
  //     {
  //       Arn: { Ref: 'MyTopicA5E3E2E83' },
  //       Id: 'Target0',
  //       RoleArn: { 'Fn::GetAtt': ['MyRuleEventsRoleF186CAE5', 'Arn'] },
  //     },
  //     {
  //       Arn: { Ref: 'MyTopicBE570F033' },
  //       Id: 'Target1',
  //       RoleArn: { 'Fn::GetAtt': ['MyRuleEventsRoleF186CAE5', 'Arn'] },
  //     },
  //   ],
  // });

  const template = Template.synth(stack);
  Template.resources(stack, iamRole.IamRole).toHaveLength(1);
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    eventsAssumeRolePolicy,
  );
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::IAM::Role', 1);
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Role', {
  //   AssumeRolePolicyDocument: {
  //     Statement: [{
  //       Action: 'sts:AssumeRole',
  //       Effect: 'Allow',
  //       Principal: { Service: 'events.amazonaws.com' },
  //     }],
  //     Version: '2012-10-17',
  //   },
  // });

  Template.resources(stack, iamRolePolicy.IamRolePolicy).toHaveLength(1);
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        {
          actions: ["sns:Publish"],
          effect: "Allow",
          resources: [stack.resolve(topicA.topicArn)],
        },
        {
          actions: ["sns:Publish"],
          effect: "Allow",
          resources: [stack.resolve(topicB.topicArn)],
        },
      ],
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::IAM::Policy', 1);
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Policy', {
  //   PolicyDocument: {
  //     Statement: [
  //       {
  //         Action: 'sns:Publish',
  //         Effect: 'Allow',
  //         Resource: { Ref: 'MyTopicA5E3E2E83' },
  //       },
  //       {
  //         Action: 'sns:Publish',
  //         Effect: 'Allow',
  //         Resource: { Ref: 'MyTopicBE570F033' },
  //       },
  //     ],
  //   },
  // });

  Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(0); // no topic policy needed
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::SNS::TopicPolicy', 0); // no topic policy needed
});

test("one target with a role and one without", () => {
  // GIVEN
  const stack = new AwsStack();
  const topicA = new notify.Topic(stack, "MyTopicA");
  const topicB = new notify.Topic(stack, "MyTopicB");
  const rule = new notify.Rule(stack, "MyRule", {
    schedule: notify.Schedule.rate(Duration.hours(1)),
  });

  // WHEN
  rule.addTarget(new targets.SnsTopic(topicA, { authorizeUsingRole: true }));
  rule.addTarget(new targets.SnsTopic(topicB, { authorizeUsingRole: false }));

  // THEN
  expect(eventTarget(stack, "Target0")).toMatchObject({
    arn: stack.resolve(topicA.topicArn),
    role_arn: stack.resolve(eventsRole(rule).roleArn),
  });
  const targetB = eventTarget(stack, "Target1");
  expect(targetB).toMatchObject({ arn: stack.resolve(topicB.topicArn) });
  expect(targetB.role_arn).toBeUndefined();
  // OLD CFN:
  // Template.fromStack(stack).hasResourceProperties('AWS::Events::Rule', {
  //   ScheduleExpression: 'rate(1 hour)',
  //   State: 'ENABLED',
  //   Targets: [
  //     {
  //       Arn: { Ref: 'MyTopicA5E3E2E83' },
  //       Id: 'Target0',
  //       RoleArn: { 'Fn::GetAtt': ['MyRuleEventsRoleF186CAE5', 'Arn'] },
  //     },
  //     {
  //       Arn: { Ref: 'MyTopicBE570F033' },
  //       Id: 'Target1',
  //     },
  //   ],
  // });

  const template = Template.synth(stack);
  Template.resources(stack, iamRole.IamRole).toHaveLength(1);
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    eventsAssumeRolePolicy,
  );
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::IAM::Role', 1);
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Role', {
  //   AssumeRolePolicyDocument: {
  //     Statement: [{
  //       Action: 'sts:AssumeRole',
  //       Effect: 'Allow',
  //       Principal: { Service: 'events.amazonaws.com' },
  //     }],
  //     Version: '2012-10-17',
  //   },
  // });

  Template.resources(stack, iamRolePolicy.IamRolePolicy).toHaveLength(1);
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [
        {
          actions: ["sns:Publish"],
          effect: "Allow",
          resources: [stack.resolve(topicA.topicArn)],
        },
      ],
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::IAM::Policy', 1);
  // Template.fromStack(stack).hasResourceProperties('AWS::IAM::Policy', {
  //   PolicyDocument: {
  //     Statement: [
  //       {
  //         Action: 'sns:Publish',
  //         Effect: 'Allow',
  //         Resource: { Ref: 'MyTopicA5E3E2E83' },
  //       },
  //     ],
  //   },
  // });

  Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(1);
  template.toHaveResourceWithProperties(snsTopicPolicy.SnsTopicPolicy, {
    arn: stack.resolve(topicB.topicArn),
  });
  template.toHaveDataSourceWithProperties(
    dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
    {
      statement: [topicPolicyStatement(stack, topicB, rule)],
    },
  );
  // OLD CFN:
  // Template.fromStack(stack).resourceCountIs('AWS::SNS::TopicPolicy', 1);
  // Template.fromStack(stack).hasResourceProperties('AWS::SNS::TopicPolicy', {
  //   PolicyDocument: {
  //     Statement: [
  //       {
  //         Sid: '0',
  //         Action: 'sns:Publish',
  //         Effect: 'Allow',
  //         Principal: { Service: 'events.amazonaws.com' },
  //         Resource: { Ref: 'MyTopicBE570F033' },
  //       },
  //     ],
  //     Version: '2012-10-17',
  //   },
  //   Topics: [{ Ref: 'MyTopicBE570F033' }],
  // });
});

// TERRACONSTRUCTS-SPECIFIC: tests below have no upstream counterpart. They
// cover the TerraConstructs deviations (aws:SourceArn scoping, KMS key policy)
// and target options that upstream only tests on other targets.
describe("TerraConstructs-specific", () => {
  test("same rule targeting a topic twice results in a single policy statement", () => {
    // GIVEN
    const stack = new AwsStack();
    const topic = new notify.Topic(stack, "MyTopic");
    const rule = new notify.Rule(stack, "MyRule", {
      schedule: notify.Schedule.rate(Duration.hours(1)),
    });

    // WHEN
    rule.addTarget(new targets.SnsTopic(topic));
    rule.addTarget(new targets.SnsTopic(topic));

    // THEN
    Template.synth(stack).toHaveDataSourceWithProperties(
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
      {
        statement: [topicPolicyStatement(stack, topic, rule)],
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

  test("retry policy and dead letter queue resource policy", () => {
    // GIVEN
    const stack = new AwsStack();
    const topic = new notify.Topic(stack, "MyTopic");
    const deadLetterQueue = new notify.Queue(stack, "MyDeadLetterQueue");
    const rule = new notify.Rule(stack, "MyRule", {
      schedule: notify.Schedule.rate(Duration.hours(1)),
    });

    // WHEN
    rule.addTarget(
      new targets.SnsTopic(topic, {
        deadLetterQueue,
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
          arn: stack.resolve(deadLetterQueue.queueArn),
        },
        retry_policy: {
          maximum_event_age_in_seconds: 7200,
          maximum_retry_attempts: 2,
        },
      },
    );
    template.toHaveResourceWithProperties(sqsQueuePolicy.SqsQueuePolicy, {
      queue_url: stack.resolve(deadLetterQueue.queueUrl),
    });
    template.toHaveDataSourceWithProperties(
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
      {
        statement: [
          {
            sid: `AllowEventRule${AwsStack.uniqueId(rule.node)}`,
            actions: ["sqs:SendMessage"],
            condition: [
              {
                test: "ArnEquals",
                values: [stack.resolve(rule.ruleArn)],
                variable: "aws:SourceArn",
              },
            ],
            effect: "Allow",
            principals: eventsPrincipal,
            resources: [stack.resolve(deadLetterQueue.queueArn)],
          },
        ],
      },
    );
  });

  test("encrypted topic grants the key to EventBridge", () => {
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
    // the topic policy is scoped to the rule
    Template.synth(stack).toHaveDataSourceWithProperties(
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
      {
        statement: [topicPolicyStatement(stack, topic, rule)],
      },
    );
    // the key grant has no source conditions: they are not supported for
    // EventBridge-to-encrypted topics
    // https://docs.aws.amazon.com/sns/latest/dg/sns-key-management.html#compatibility-with-aws-services
    expect(keyPolicyStatements(stack)).toContainEqual({
      actions: ["kms:Decrypt", "kms:GenerateDataKey*"],
      effect: "Allow",
      principals: eventsPrincipal,
      resources: ["*"],
    });
    expect(
      keyPolicyStatements(stack).filter((st: any) => st.condition),
    ).toHaveLength(0);
  });

  test("encrypted topic with authorizeUsingRole grants the key to the role", () => {
    // GIVEN
    const stack = new AwsStack();
    const key = new encryption.Key(stack, "Key");
    const topic = new notify.Topic(stack, "MyTopic", { masterKey: key });
    const rule = new notify.Rule(stack, "MyRule", {
      schedule: notify.Schedule.rate(Duration.hours(1)),
    });

    // WHEN
    rule.addTarget(new targets.SnsTopic(topic, { authorizeUsingRole: true }));

    // THEN
    Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(0);
    Template.synth(stack).toHaveDataSourceWithProperties(
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
      {
        statement: [
          {
            actions: ["sns:Publish"],
            effect: "Allow",
            resources: [stack.resolve(topic.topicArn)],
          },
          {
            actions: ["kms:Decrypt", "kms:GenerateDataKey*"],
            effect: "Allow",
            resources: [stack.resolve(key.keyArn)],
          },
        ],
      },
    );
    // the events service principal is not added to the key policy
    expect(
      keyPolicyStatements(stack).filter((st: any) =>
        st.actions.includes("kms:Decrypt"),
      ),
    ).toHaveLength(0);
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
    Template.synth(stack).toHaveResourceWithProperties(
      cloudwatchEventTarget.CloudwatchEventTarget,
      {
        arn: "arn:aws:sns:us-east-1:123456789012:my-topic",
      },
    );
    Template.resources(stack, snsTopicPolicy.SnsTopicPolicy).toHaveLength(0);
  });
});
