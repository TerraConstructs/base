import { dataAwsIamPolicyDocument } from "@cdktn/provider-aws";
import "cdktn/lib/testing/adapters/jest";
import { Testing } from "cdktn";
import { AwsStack } from "../../../../../src/aws/aws-stack";
import * as compute from "../../../../../src/aws/compute";
import * as tasks from "../../../../../src/aws/compute/tasks";
import * as notify from "../../../../../src/aws/notify";

let stack: AwsStack;
let connection: notify.IConnection;

const expectTaskWithParameters = (
  task: tasks.HttpInvoke,
  parameters: any,
  queryLanguage?: compute.QueryLanguage,
) => {
  expect(stack.resolve(task.toStateJson())).toEqual({
    QueryLanguage: queryLanguage,
    Type: "Task",
    Resource:
      "arn:${data.aws_partition.Partitition.partition}:states:::http:invoke",
    // Resource: {
    //   "Fn::Join": [
    //     "",
    //     [
    //       "arn:",
    //       {
    //         Ref: "AWS::Partition",
    //       },
    //       ":states:::http:invoke",
    //     ],
    //   ],
    // },
    End: true,
    Parameters:
      queryLanguage === compute.QueryLanguage.JSONATA ? undefined : parameters,
    Arguments:
      queryLanguage === compute.QueryLanguage.JSONATA ? parameters : undefined,
  });
};

describe("AWS::StepFunctions::Tasks::HttpInvoke", () => {
  beforeEach(() => {
    const app = Testing.app();
    stack = new AwsStack(app);
    connection = new notify.Connection(stack, "Connection", {
      authorization: notify.Authorization.basic("username", "password"), // TODO: should be sensitive
      connectionName: "testConnection",
    });
  });

  test("invoke with default props", () => {
    const task = new tasks.HttpInvoke(stack, "Task", {
      apiRoot: "https://api.example.com",
      apiEndpoint: compute.TaskInput.fromText("path/to/resource"),
      connection,
      method: compute.TaskInput.fromText("POST"),
    });

    expectTaskWithParameters(task, {
      ApiEndpoint: "https://api.example.com/path/to/resource",
      Authentication: {
        ConnectionArn: stack.resolve(connection.connectionArn),
      },
      Method: "POST",
    });
  });

  test("invoke with default props - using JSONata", () => {
    const task = tasks.HttpInvoke.jsonata(stack, "Task", {
      apiRoot: "https://api.example.com",
      apiEndpoint: compute.TaskInput.fromText("path/to/resource"),
      method: compute.TaskInput.fromText("POST"),
      connection,
    });

    expectTaskWithParameters(
      task,
      {
        ApiEndpoint:
          "{% 'https://api.example.com' & '/' & 'path/to/resource' %}",
        Authentication: {
          ConnectionArn: stack.resolve(connection.connectionArn),
        },
        Method: "POST",
      },
      compute.QueryLanguage.JSONATA,
    );
  });

  test("invoke with all props", () => {
    const task = new tasks.HttpInvoke(stack, "Task", {
      apiRoot: "https://api.example.com",
      apiEndpoint: compute.TaskInput.fromText("path/to/resource"),
      connection,
      headers: compute.TaskInput.fromObject({
        "custom-header": "custom-value",
      }),
      method: compute.TaskInput.fromText("POST"),
      urlEncodingFormat: tasks.URLEncodingFormat.BRACKETS,
      queryStringParameters: compute.TaskInput.fromObject({
        foo: "bar",
      }),
    });

    expectTaskWithParameters(task, {
      ApiEndpoint: "https://api.example.com/path/to/resource",
      Authentication: {
        ConnectionArn: stack.resolve(connection.connectionArn),
      },
      Method: "POST",
      Headers: {
        "custom-header": "custom-value",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      Transform: {
        RequestBodyEncoding: "URL_ENCODED",
        RequestEncodingOptions: {
          ArrayFormat: tasks.URLEncodingFormat.BRACKETS,
        },
      },
      QueryParameters: {
        foo: "bar",
      },
    });
  });

  test("invoke with default urlEncodingFormat", () => {
    const task = new tasks.HttpInvoke(stack, "Task", {
      apiRoot: "https://api.example.com",
      apiEndpoint: compute.TaskInput.fromText("path/to/resource"),
      method: compute.TaskInput.fromText("POST"),
      connection,
      urlEncodingFormat: tasks.URLEncodingFormat.DEFAULT,
    });

    expectTaskWithParameters(task, {
      ApiEndpoint: "https://api.example.com/path/to/resource",
      Authentication: {
        ConnectionArn: stack.resolve(connection.connectionArn),
      },
      Method: "POST",
      Headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      Transform: {
        RequestBodyEncoding: "URL_ENCODED",
      },
    });
  });

  test("invoke with no urlEncodingFormat", () => {
    const task = new tasks.HttpInvoke(stack, "Task", {
      apiRoot: "https://api.example.com",
      apiEndpoint: compute.TaskInput.fromText("path/to/resource"),
      method: compute.TaskInput.fromText("POST"),
      connection,
      urlEncodingFormat: tasks.URLEncodingFormat.NONE,
    });

    expectTaskWithParameters(task, {
      ApiEndpoint: "https://api.example.com/path/to/resource",
      Authentication: {
        ConnectionArn: stack.resolve(connection.connectionArn),
      },
      Method: "POST",
    });
  });

  test("Can use JSONata expression to apiEndpoint", () => {
    const task = tasks.HttpInvoke.jsonata(stack, "Task", {
      apiRoot: "{% 'https://' & $domain %}",
      apiEndpoint: compute.TaskInput.fromText("{% 'items/' & $item.id %}"),
      method: compute.TaskInput.fromText("GET"),
      connection,
    });

    expectTaskWithParameters(
      task,
      {
        ApiEndpoint: "{% 'https://' & $domain & '/' & 'items/' & $item.id %}",
        Authentication: {
          ConnectionArn: stack.resolve(connection.connectionArn),
        },
        Method: "GET",
      },
      compute.QueryLanguage.JSONATA,
    );
  });

  test("When use JSONata expression to only apiEndpoint, then should allow only apiRoot in policy", () => {
    const task = tasks.HttpInvoke.jsonata(stack, "Task", {
      apiRoot: "https://api.example.com",
      apiEndpoint: compute.TaskInput.fromText("{% 'items/' & $item.id %}"),
      method: compute.TaskInput.fromText("GET"),
      connection,
    });
    new compute.StateMachine(stack, "StateMachine", {
      definitionBody: compute.DefinitionBody.fromChainable(task),
    });

    expectTaskWithParameters(
      task,
      {
        ApiEndpoint:
          "{% 'https://api.example.com' & '/' & 'items/' & $item.id %}",
        Authentication: {
          ConnectionArn: stack.resolve(connection.connectionArn),
        },
        Method: "GET",
      },
      compute.QueryLanguage.JSONATA,
    );

    // Do prepare run to resolve all Terraform resources
    stack.prepareStack();
    expect(Testing.synth(stack)).toHaveDataSourceWithProperties(
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
      {
        statement: [
          {
            actions: ["events:RetrieveConnectionCredentials"],
            effect: "Allow",
            resources: [stack.resolve(connection.connectionArn)],
          },
          {
            actions: [
              "secretsmanager:GetSecretValue",
              "secretsmanager:DescribeSecret",
            ],
            effect: "Allow",
            resources: [stack.resolve(connection.connectionSecretArn)],
          },
          {
            actions: ["states:InvokeHTTPEndpoint"],
            condition: [
              {
                test: "StringLike",
                values: ["https://api.example.com*"],
                variable: "states:HTTPEndpoint",
              },
            ],
            effect: "Allow",
            resources: ["*"],
          },
        ],
      },
    );
  });

  test("When use JSONata expression to apiRoot, then should allow all endpoint in policy", () => {
    const task = tasks.HttpInvoke.jsonata(stack, "Task", {
      apiRoot: "{% 'https://' & $domain %}",
      apiEndpoint: compute.TaskInput.fromText("items/"),
      method: compute.TaskInput.fromText("GET"),
      connection,
    });
    new compute.StateMachine(stack, "StateMachine", {
      definitionBody: compute.DefinitionBody.fromChainable(task),
    });

    expectTaskWithParameters(
      task,
      {
        ApiEndpoint: "{% 'https://' & $domain & '/' & 'items/' %}",
        Authentication: {
          ConnectionArn: stack.resolve(connection.connectionArn),
        },
        Method: "GET",
      },
      compute.QueryLanguage.JSONATA,
    );

    // Do prepare run to resolve all Terraform resources
    stack.prepareStack();
    expect(Testing.synth(stack)).toHaveDataSourceWithProperties(
      dataAwsIamPolicyDocument.DataAwsIamPolicyDocument,
      {
        statement: [
          {
            actions: ["events:RetrieveConnectionCredentials"],
            effect: "Allow",
            resources: [stack.resolve(connection.connectionArn)],
          },
          {
            actions: [
              "secretsmanager:GetSecretValue",
              "secretsmanager:DescribeSecret",
            ],
            effect: "Allow",
            resources: [stack.resolve(connection.connectionSecretArn)],
          },
          {
            actions: ["states:InvokeHTTPEndpoint"],
            condition: [
              {
                test: "StringLike",
                values: ["*"],
                variable: "states:HTTPEndpoint",
              },
            ],
            effect: "Allow",
            resources: ["*"],
          },
        ],
      },
    );
  });
});
