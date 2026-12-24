import { sfnStateMachine } from "@cdktn/provider-aws";
import "cdktn/lib/testing/adapters/jest";
import { Testing } from "cdktn";
import { AwsStack } from "../../../../../src/aws/aws-stack";
import * as compute from "../../../../../src/aws/compute";
import { StepFunctionsInvokeActivity } from "../../../../../src/aws/compute/tasks/stepfunctions/invoke-activity";

test("Activity can be used in a Task", () => {
  // GIVEN
  const app = Testing.app();
  const stack = new AwsStack(app);

  // WHEN
  const activity = new compute.Activity(stack, "Activity");
  const task = new StepFunctionsInvokeActivity(stack, "Task", { activity });
  new compute.StateMachine(stack, "SM", {
    definitionBody: compute.DefinitionBody.fromChainable(task),
  });

  // THEN
  // Do prepare run to resolve all Terraform resources
  stack.prepareStack();
  const synthesized = Testing.synth(stack);
  // expect(synthesized).toMatchSnapshot();
  expect(synthesized).toHaveResourceWithProperties(
    sfnStateMachine.SfnStateMachine,
    {
      definition:
        '{"StartAt":"Task","States":{"Task":{"End":true,"Type":"Task","Resource":"${aws_sfn_activity.Activity_04690B0A.id}"}}}',
    },
  );
  // Template.fromStack(stack).hasResourceProperties(
  //   "AWS::StepFunctions::StateMachine",
  //   {
  //     DefinitionString: {
  //       "Fn::Join": [
  //         "",
  //         [
  //           '{"StartAt":"Task","States":{"Task":{"End":true,"Type":"Task","Resource":"',
  //           { Ref: "Activity04690B0A" },
  //           '"}}}',
  //         ],
  //       ],
  //     },
  //   },
  // );
});

test("Activity can be used in a Task - using JSONata", () => {
  // GIVEN
  const stack = new AwsStack(Testing.app());
  const activity = new compute.Activity(stack, "Activity");

  // WHEN
  const task = StepFunctionsInvokeActivity.jsonata(stack, "Task", {
    activity,
    arguments: { foo: "{% $states.input.bar %}" },
    outputs: "{% $states.result %}",
  });

  // THEN
  expect(stack.resolve(task.toStateJson())).toEqual({
    Type: "Task",
    QueryLanguage: "JSONata",
    Resource: "${aws_sfn_activity.Activity_04690B0A.id}",
    End: true,
    Arguments: { foo: "{% $states.input.bar %}" },
    Output: "{% $states.result %}",
  });
});

test("Activity parameters are rendered - using JSONPath", () => {
  // GIVEN
  const stack = new AwsStack(Testing.app());
  const activity = new compute.Activity(stack, "Activity");

  // WHEN
  const task = StepFunctionsInvokeActivity.jsonPath(stack, "Task", {
    activity,
    parameters: { foo: compute.JsonPath.stringAt("$.bar") },
  });

  // THEN
  expect(stack.resolve(task.toStateJson())).toEqual({
    Type: "Task",
    Resource: "${aws_sfn_activity.Activity_04690B0A.id}",
    End: true,
    Parameters: { "foo.$": "$.bar" },
  });
});
