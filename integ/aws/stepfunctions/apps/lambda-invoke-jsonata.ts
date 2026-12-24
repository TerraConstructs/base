// https://github.com/aws/aws-cdk/blob/v2.263.0/packages/%40aws-cdk-testing/framework-integ/test/aws-stepfunctions-tasks/test/lambda/integ.invoke-jsonata.ts
import * as path from "path";
import { App, LocalBackend } from "cdktn";
import { aws, Duration } from "../../../../src";

const environmentName = process.env.ENVIRONMENT_NAME ?? "test";
const region = process.env.AWS_REGION ?? "us-east-1";
const outdir = process.env.OUT_DIR ?? "cdktf.out";
const stackName = process.env.STACK_NAME ?? "lambda-invoke-jsonata";

/*
 * Creates a state machine with a task state to invoke a Lambda function
 * The state machine creates a couple of Lambdas that pass results forward
 * and into a Choice state that validates the output.
 *
 * Stack verification steps:
 * The generated State Machine can be executed from the CLI (or Step Functions console)
 * and runs with an execution status of `Succeeded`.
 *
 * -- aws stepfunctions start-execution --state-machine-arn <state-machine-arn-from-output> provides execution arn
 * -- aws stepfunctions describe-execution --execution-arn <state-machine-arn-from-output> returns a status of `Succeeded`
 */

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

const submitJob = aws.compute.tasks.LambdaInvoke.jsonata(
  stack,
  "Invoke Handler",
  {
    lambdaFunction: new aws.compute.NodejsFunction(stack, "submitJobLambda", {
      depsLockFilePath: path.join(__dirname, "bun.lock"),
      entry: path.join(__dirname, "handlers", "hello-world-status", "index.ts"),
    }),
    payload: aws.compute.TaskInput.fromObject({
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
  },
);

const checkJobState = aws.compute.tasks.LambdaInvoke.jsonata(
  stack,
  "Check the job state",
  {
    lambdaFunction: new aws.compute.NodejsFunction(
      stack,
      "checkJobStateLambda",
      {
        depsLockFilePath: path.join(__dirname, "bun.lock"),
        entry: path.join(__dirname, "handlers", "check-job-state", "index.ts"),
      },
    ),
    outputs: {
      status: "{% $states.result.Payload.status %}",
    },
  },
);

const isComplete = aws.compute.Choice.jsonata(stack, "Job Complete?");
const jobFailed = aws.compute.Fail.jsonata(stack, "Job Failed", {
  cause: "Job Failed",
  error: "Received a status that was not 200",
});
const finalStatus = aws.compute.Pass.jsonata(stack, "Final step");

const chain = aws.compute.Chain.start(submitJob)
  .next(checkJobState)
  .next(
    isComplete
      .when(
        aws.compute.Condition.jsonata("{% $states.input.status = 'FAILED' %}"),
        jobFailed,
      )
      .when(
        aws.compute.Condition.jsonata(
          "{% $states.input.status = 'SUCCEEDED' %}",
        ),
        finalStatus,
      ),
  );

new aws.compute.StateMachine(stack, "StateMachine", {
  definitionBody: aws.compute.DefinitionBody.fromChainable(chain),
  timeout: Duration.seconds(30),
  registerOutputs: true,
  outputName: "state_machine",
});

app.synth();
