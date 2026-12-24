import { sfnStateMachine } from "@cdktn/provider-aws";
import { Testing } from "cdktn";
import "cdktn/lib/testing/adapters/jest";
import { compute, AwsStack } from "../../../src/aws";
import { Duration } from "../../../src/duration";
import { Template } from "../../assertions";

const {
  Choice,
  Condition,
  DefinitionBody,
  Fail,
  JsonPath,
  Pass,
  QueryLanguage,
  StateMachine,
  Succeed,
  TaskInput,
  Wait,
  WaitTime,
} = compute;
const { LambdaInvoke } = compute.tasks;

const LAMBDA_RETRY = [
  {
    ErrorEquals: [
      "Lambda.ClientExecutionTimeoutException",
      "Lambda.ServiceException",
      "Lambda.AWSLambdaException",
      "Lambda.SdkClientException",
    ],
    IntervalSeconds: 2,
    MaxAttempts: 6,
    BackoffRate: 2,
  },
];

describe("JSONata State Machine", () => {
  let stack: AwsStack;

  beforeEach(() => {
    stack = new AwsStack(Testing.app());
  });

  /** The `definition` string exactly as written to cdk.tf.json. */
  function definitionString(): string {
    const [stateMachine] = Object.values(
      Template.resourceObjects(stack, sfnStateMachine.SfnStateMachine),
    ) as { definition: string }[];
    return stateMachine.definition;
  }

  function newFunction(id: string) {
    return new compute.LambdaFunction(stack, id, {
      code: compute.Code.fromInline("foo"),
      handler: "handler",
      runtime: compute.Runtime.NODEJS_LATEST,
    });
  }

  test("JSONata as the query language of the whole state machine", () => {
    // WHEN
    const fn = newFunction("Fn");
    const invoke = LambdaInvoke.jsonata(stack, "Invoke", {
      lambdaFunction: fn,
      payload: TaskInput.fromObject({ id: "{% $states.input.id %}" }),
      outputs: { status: "{% $states.result.Payload.status %}" },
    });
    const done = Pass.jsonata(stack, "Done", {
      assign: { status: "{% $states.input.status %}" },
      outputs: { ok: "{% $states.input.status = 'OK' %}" },
    });
    const failed = Fail.jsonata(stack, "Failed", {
      cause: "{% $states.input.status %}",
    });
    new StateMachine(stack, "StateMachine", {
      queryLanguage: QueryLanguage.JSONATA,
      definitionBody: DefinitionBody.fromChainable(
        invoke.next(
          Choice.jsonata(stack, "Succeeded?")
            .when(Condition.jsonata("{% $states.input.status = 'OK' %}"), done)
            .otherwise(failed),
        ),
      ),
    });

    // THEN
    expect(JSON.parse(definitionString())).toStrictEqual({
      QueryLanguage: "JSONata",
      StartAt: "Invoke",
      States: {
        Invoke: {
          Type: "Task",
          Resource:
            "arn:${data.aws_partition.Partitition.partition}:states:::lambda:invoke",
          Arguments: {
            FunctionName: stack.resolve(fn.functionArn),
            Payload: { id: "{% $states.input.id %}" },
          },
          Output: { status: "{% $states.result.Payload.status %}" },
          Retry: LAMBDA_RETRY,
          Next: "Succeeded?",
        },
        "Succeeded?": {
          Type: "Choice",
          Choices: [
            {
              Condition: "{% $states.input.status = 'OK' %}",
              Next: "Done",
            },
          ],
          Default: "Failed",
        },
        Done: {
          Type: "Pass",
          Assign: { status: "{% $states.input.status %}" },
          Output: { ok: "{% $states.input.status = 'OK' %}" },
          End: true,
        },
        Failed: {
          Type: "Fail",
          Cause: "{% $states.input.status %}",
        },
      },
    });
  });

  test("Terraform template sequences only reach the definition escaped", () => {
    // WHEN
    new StateMachine(stack, "StateMachine", {
      definitionBody: DefinitionBody.fromChainable(
        Pass.jsonata(stack, "Pass", {
          assign: { total: "{% $states.input.count % 2 %}" },
          outputs: {
            object: '{%{"a": $total}%}',
            literal: "{% '${x}' & '%{if y}' %}",
          },
        }),
      ),
    });

    // THEN
    const definition = definitionString();
    expect(definition).toContain('"{% $states.input.count % 2 %}"');
    expect(JSON.parse(definition).States.Pass.Output).toStrictEqual({
      object: '{%%{"a": $total}%}',
      literal: "{% '$${x}' & '%%{if y}' %}",
    });
    // no sequence that Terraform would evaluate
    expect(definition).not.toMatch(/(?<!\$)\$\{|(?<!%)%\{/);
  });

  test("the state language of a CustomState reaches the definition as is", () => {
    // WHEN
    const stateJson = {
      Type: "Pass",
      QueryLanguage: "JSONata",
      Output: {
        reference: '{% "${aws_lambda_function.fn.arn}" %}',
        escaped: '{%%{"a": 1}%}',
      },
    };
    const newState = (id: string) =>
      new compute.CustomState(stack, id, { stateJson });
    new StateMachine(stack, "StateMachine", {
      definitionBody: DefinitionBody.fromChainable(
        newState("Custom").next(
          new compute.Parallel(stack, "Parallel").branch(newState("Nested")),
        ),
      ),
    });

    // THEN
    const { States } = JSON.parse(definitionString());
    expect(States.Custom.Output).toStrictEqual(stateJson.Output);
    expect(States.Parallel.Branches[0].States.Nested.Output).toStrictEqual(
      stateJson.Output,
    );
  });

  // The expected definitions below are the ones aws-cdk-lib v2.263.0 renders
  // for the same program, taken from its integration test snapshots.
  describe("renders the same definition as aws-cdk-lib", () => {
    // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.state-machine-jsonata.ts
    test("JSONata states in a JSONPath state machine", () => {
      // WHEN
      const increment = {
        outputs: { count: "{% $states.input.count + 1 %}" },
      };
      const jsonPathPass = Pass.jsonPath(stack, "JSONPathPass", {
        parameters: {
          count: JsonPath.mathAdd(JsonPath.numberAt("$.init"), 1),
        },
      });
      const jsonataPass = Pass.jsonata(stack, "JSONataPass", increment);
      const choice = Choice.jsonata(stack, "Choice", increment);
      const wait = Wait.jsonata(stack, "Wait", {
        time: WaitTime.seconds("{% $states.input.count %}"),
        ...increment,
      });
      const succeed = Succeed.jsonata(stack, "Succeed", increment);
      new StateMachine(stack, "StateMachine", {
        definitionBody: DefinitionBody.fromChainable(
          jsonPathPass.next(jsonataPass).next(
            choice
              .when(
                Condition.jsonata(`{%
          $states.input.count % 2 = 1
        %}`),
                wait.next(succeed),
                increment,
              )
              .otherwise(succeed),
          ),
        ),
      });

      // THEN
      expect(JSON.parse(definitionString())).toStrictEqual(
        JSON.parse(
          String.raw`{"StartAt":"JSONPathPass","States":{"JSONPathPass":{"Type":"Pass","Parameters":{"count.$":"States.MathAdd($.init, 1)"},"Next":"JSONataPass"},"JSONataPass":{"Type":"Pass","QueryLanguage":"JSONata","Output":{"count":"{% $states.input.count + 1 %}"},"Next":"Choice"},"Choice":{"Type":"Choice","QueryLanguage":"JSONata","Output":{"count":"{% $states.input.count + 1 %}"},"Choices":[{"Condition":"{%\n          $states.input.count % 2 = 1\n        %}","Output":{"count":"{% $states.input.count + 1 %}"},"Next":"Wait"}],"Default":"Succeed"},"Succeed":{"Type":"Succeed","QueryLanguage":"JSONata","Output":{"count":"{% $states.input.count + 1 %}"}},"Wait":{"Type":"Wait","QueryLanguage":"JSONata","Seconds":"{% $states.input.count %}","Output":{"count":"{% $states.input.count + 1 %}"},"Next":"Succeed"}}}`,
        ),
      );
    });

    // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions/test/integ.state-machine-variables.ts
    test("variables shared by JSONata and JSONPath states", () => {
      // WHEN
      const jsonPathIncrement = {
        assign: {
          count: JsonPath.mathAdd(JsonPath.numberAt("$count"), 1),
        },
      };
      new StateMachine(stack, "StateMachine", {
        definitionBody: DefinitionBody.fromChainable(
          Pass.jsonata(stack, "Step1", {
            assign: { count: "{% $states.input.init + 1 %}" },
          })
            .next(Pass.jsonPath(stack, "Step2", jsonPathIncrement))
            .next(
              Pass.jsonata(stack, "Step3", {
                assign: { count: "{% $count + 1 %}" },
              }),
            )
            .next(Pass.jsonPath(stack, "Step4", jsonPathIncrement))
            .next(
              Pass.jsonata(stack, "Step5", {
                outputs: { count: "{% $count + 1 %}" },
              }),
            ),
        ),
      });

      // THEN
      expect(JSON.parse(definitionString())).toStrictEqual(
        JSON.parse(
          String.raw`{"StartAt":"Step1","States":{"Step1":{"Type":"Pass","QueryLanguage":"JSONata","Next":"Step2","Assign":{"count":"{% $states.input.init + 1 %}"}},"Step2":{"Type":"Pass","Next":"Step3","Assign":{"count.$":"States.MathAdd($count, 1)"}},"Step3":{"Type":"Pass","QueryLanguage":"JSONata","Next":"Step4","Assign":{"count":"{% $count + 1 %}"}},"Step4":{"Type":"Pass","Next":"Step5","Assign":{"count.$":"States.MathAdd($count, 1)"}},"Step5":{"Type":"Pass","QueryLanguage":"JSONata","Output":{"count":"{% $count + 1 %}"},"End":true}}}`,
        ),
      );
    });

    // https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions-tasks/test/lambda/integ.invoke-jsonata.ts
    test("Lambda tasks followed by a Choice", () => {
      // WHEN
      const submitJobLambda = newFunction("submitJobLambda");
      const checkJobStateLambda = newFunction("checkJobStateLambda");
      const submitJob = LambdaInvoke.jsonata(stack, "Invoke Handler", {
        lambdaFunction: submitJobLambda,
        payload: TaskInput.fromObject({
          execId: "{% $states.context.Execution.Id %}",
          execInput: "{% $states.context.Execution.Input %}",
          execName: "{% $states.context.Execution.Name %}",
          execRoleArn: "{% $states.context.Execution.RoleArn %}",
          execStartTime: "{% $states.context.Execution.StartTime %}",
          stateEnteredTime: "{% $states.context.State.EnteredTime %}",
          stateName: "{% $states.context.State.Name %}",
          stateRetryCount: "{% $states.context.State.RetryCount %}",
          stateMachineId: "{% $states.context.StateMachine.Id %}",
          stateMachineName: "{% $states.context.StateMachine.Name %}",
        }),
        outputs: "{% $states.result.Payload %}",
      });
      const checkJobState = LambdaInvoke.jsonata(stack, "Check the job state", {
        lambdaFunction: checkJobStateLambda,
        outputs: { status: "{% $states.result.Payload.status %}" },
      });
      const jobFailed = Fail.jsonata(stack, "Job Failed", {
        cause: "Job Failed",
        error: "Received a status that was not 200",
      });
      const finalStatus = Pass.jsonata(stack, "Final step");
      new StateMachine(stack, "StateMachine", {
        definitionBody: DefinitionBody.fromChainable(
          submitJob
            .next(checkJobState)
            .next(
              Choice.jsonata(stack, "Job Complete?")
                .when(
                  Condition.jsonata("{% $states.input.status = 'FAILED' %}"),
                  jobFailed,
                )
                .when(
                  Condition.jsonata("{% $states.input.status = 'SUCCEEDED' %}"),
                  finalStatus,
                ),
            ),
        ),
        timeout: Duration.seconds(30),
      });

      // THEN
      const partition = "${data.aws_partition.Partitition.partition}";
      expect(JSON.parse(definitionString())).toStrictEqual(
        JSON.parse(
          `{"StartAt":"Invoke Handler","States":{"Invoke Handler":{"QueryLanguage":"JSONata","Next":"Check the job state","Retry":[{"ErrorEquals":["Lambda.ClientExecutionTimeoutException","Lambda.ServiceException","Lambda.AWSLambdaException","Lambda.SdkClientException"],"IntervalSeconds":2,"MaxAttempts":6,"BackoffRate":2}],"Type":"Task","Arguments":{"FunctionName":"${stack.resolve(submitJobLambda.functionArn)}","Payload":{"execId":"{% $states.context.Execution.Id %}","execInput":"{% $states.context.Execution.Input %}","execName":"{% $states.context.Execution.Name %}","execRoleArn":"{% $states.context.Execution.RoleArn %}","execStartTime":"{% $states.context.Execution.StartTime %}","stateEnteredTime":"{% $states.context.State.EnteredTime %}","stateName":"{% $states.context.State.Name %}","stateRetryCount":"{% $states.context.State.RetryCount %}","stateMachineId":"{% $states.context.StateMachine.Id %}","stateMachineName":"{% $states.context.StateMachine.Name %}"}},"Output":"{% $states.result.Payload %}","Resource":"arn:${partition}:states:::lambda:invoke"},"Check the job state":{"QueryLanguage":"JSONata","Next":"Job Complete?","Retry":[{"ErrorEquals":["Lambda.ClientExecutionTimeoutException","Lambda.ServiceException","Lambda.AWSLambdaException","Lambda.SdkClientException"],"IntervalSeconds":2,"MaxAttempts":6,"BackoffRate":2}],"Type":"Task","Arguments":{"FunctionName":"${stack.resolve(checkJobStateLambda.functionArn)}","Payload":"{% $states.input %}"},"Output":{"status":"{% $states.result.Payload.status %}"},"Resource":"arn:${partition}:states:::lambda:invoke"},"Job Complete?":{"Type":"Choice","QueryLanguage":"JSONata","Choices":[{"Condition":"{% $states.input.status = 'FAILED' %}","Next":"Job Failed"},{"Condition":"{% $states.input.status = 'SUCCEEDED' %}","Next":"Final step"}]},"Job Failed":{"Type":"Fail","QueryLanguage":"JSONata","Error":"Received a status that was not 200","Cause":"Job Failed"},"Final step":{"Type":"Pass","QueryLanguage":"JSONata","End":true}},"TimeoutSeconds":30}`,
        ),
      );
    });
  });
});
