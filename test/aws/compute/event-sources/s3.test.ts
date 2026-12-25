import { lambdaPermission, s3BucketNotification } from "@cdktn/provider-aws";
import { Testing } from "cdktn";
import "cdktn/lib/testing/adapters/jest";
import { TestFunction } from "./test-function";
import { compute, storage, AwsStack } from "../../../../src/aws";
import { Template } from "../../../assertions";

describe("S3EventSource", () => {
  let stack: AwsStack;
  beforeEach(() => {
    stack = new AwsStack(Testing.app());
  });

  test("sufficiently complex example", () => {
    // GIVEN
    const fn = new TestFunction(stack, "Fn");
    const bucket = new storage.Bucket(stack, "B");

    // WHEN
    fn.addEventSource(
      new compute.sources.S3EventSource(bucket, {
        events: [
          storage.EventType.OBJECT_CREATED,
          storage.EventType.OBJECT_REMOVED,
        ],
        filters: [{ prefix: "prefix/" }, { suffix: ".png" }],
      }),
    );

    // THEN
    const expected = Template.synth(stack);
    expected.toHaveResourceWithProperties(
      s3BucketNotification.S3BucketNotification,
      {
        bucket: "${aws_s3_bucket.B_08E7C7AF.bucket}",
        depends_on: [
          "aws_lambda_permission.B_AllowBucketNotificationsToFn_069AEFF1",
        ],
        eventbridge: false,
        lambda_function: [
          {
            events: ["s3:ObjectCreated:*"],
            filter_prefix: "prefix/", // TODO: does terraform allow prefix and suffix on same filter?
            lambda_function_arn: stack.resolve(fn.functionArn),
          },
          {
            events: ["s3:ObjectCreated:*"],
            filter_suffix: ".png",
            lambda_function_arn: stack.resolve(fn.functionArn),
          },
          {
            events: ["s3:ObjectRemoved:*"],
            filter_prefix: "prefix/",
            lambda_function_arn: stack.resolve(fn.functionArn),
          },
          {
            events: ["s3:ObjectRemoved:*"],
            filter_suffix: ".png",
            lambda_function_arn: stack.resolve(fn.functionArn),
          },
        ],
      },
    );
    expected.toHaveResourceWithProperties(lambdaPermission.LambdaPermission, {
      action: "lambda:InvokeFunction",
      function_name: stack.resolve(fn.functionArn),
      principal: "s3.amazonaws.com",
      source_account: "${data.aws_caller_identity.CallerIdentity.account_id}",
      source_arn: stack.resolve(bucket.bucketArn),
    });
    // Template.fromStack(spec).hasResourceProperties(
    //   "Custom::S3BucketNotifications",
    //   {
    //     NotificationConfiguration: {
    //       LambdaFunctionConfigurations: [
    //         {
    //           Events: ["s3:ObjectCreated:*"],
    //           Filter: {
    //             Key: {
    //               FilterRules: [
    //                 {
    //                   Name: "prefix",
    //                   Value: "prefix/",
    //                 },
    //                 {
    //                   Name: "suffix",
    //                   Value: ".png",
    //                 },
    //               ],
    //             },
    //           },
    //           LambdaFunctionArn: {
    //             "Fn::GetAtt": ["Fn9270CBC0", "Arn"],
    //           },
    //         },
    //         {
    //           Events: ["s3:ObjectRemoved:*"],
    //           Filter: {
    //             Key: {
    //               FilterRules: [
    //                 {
    //                   Name: "prefix",
    //                   Value: "prefix/",
    //                 },
    //                 {
    //                   Name: "suffix",
    //                   Value: ".png",
    //                 },
    //               ],
    //             },
    //           },
    //           LambdaFunctionArn: {
    //             "Fn::GetAtt": ["Fn9270CBC0", "Arn"],
    //           },
    //         },
    //       ],
    //     },
    //   },
    // );
  });

  // https://github.com/TerraConstructs/base/issues/211
  test.each([undefined, []])(
    "subscribes to all objects when filters is %p",
    (filters) => {
      const fn = new TestFunction(stack, "Fn");
      const bucket = new storage.Bucket(stack, "B");

      fn.addEventSource(
        new compute.sources.S3EventSource(bucket, {
          events: [
            storage.EventType.OBJECT_CREATED,
            storage.EventType.OBJECT_REMOVED,
          ],
          filters,
        }),
      );

      const template = new Template(stack);
      const [notification] = template.resourceTypeArray(
        s3BucketNotification.S3BucketNotification,
      ) as any[];
      expect(notification.lambda_function).toEqual([
        {
          events: ["s3:ObjectCreated:*"],
          lambda_function_arn: stack.resolve(fn.functionArn),
        },
        {
          events: ["s3:ObjectRemoved:*"],
          lambda_function_arn: stack.resolve(fn.functionArn),
        },
      ]);
      // one permission covers every event of the bucket
      template.resourceCountIs(lambdaPermission.LambdaPermission, 1);
    },
  );

  // test("test S3EventSource with IBucket", () => {
  //   // GIVEN
  //   const fn = new TestFunction(spec, "Fn");
  //   const bucket = storage.Bucket.fromBucketName(spec, "Bucket", "bucket-name");

  //   // WHEN
  //   fn.addEventSource(
  //     new compute.sources.S3EventSource(bucket, {
  //       events: [
  //         storage.EventType.OBJECT_CREATED,
  //         storage.EventType.OBJECT_REMOVED,
  //       ],
  //       filters: [{ prefix: "prefix/" }, { suffix: ".png" }],
  //     }),
  //   );

  //   // THEN
  //   Template.fromStack(spec).hasResourceProperties(
  //     "Custom::S3BucketNotifications",
  //     {
  //       NotificationConfiguration: {
  //         LambdaFunctionConfigurations: [
  //           {
  //             Events: ["s3:ObjectCreated:*"],
  //             Filter: {
  //               Key: {
  //                 FilterRules: [
  //                   {
  //                     Name: "prefix",
  //                     Value: "prefix/",
  //                   },
  //                   {
  //                     Name: "suffix",
  //                     Value: ".png",
  //                   },
  //                 ],
  //               },
  //             },
  //             LambdaFunctionArn: {
  //               "Fn::GetAtt": ["Fn9270CBC0", "Arn"],
  //             },
  //           },
  //           {
  //             Events: ["s3:ObjectRemoved:*"],
  //             Filter: {
  //               Key: {
  //                 FilterRules: [
  //                   {
  //                     Name: "prefix",
  //                     Value: "prefix/",
  //                   },
  //                   {
  //                     Name: "suffix",
  //                     Value: ".png",
  //                   },
  //                 ],
  //               },
  //             },
  //             LambdaFunctionArn: {
  //               "Fn::GetAtt": ["Fn9270CBC0", "Arn"],
  //             },
  //           },
  //         ],
  //       },
  //     },
  //   );
  // });
});
