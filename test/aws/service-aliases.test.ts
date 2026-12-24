import { App, Testing } from "cdktn";
import { aws } from "../../src";
import * as serviceAliases from "../../src/aws/service-aliases";

type Namespace = Record<string, unknown>;

const isNamespace = (name: string, value: unknown): value is Namespace =>
  typeof value === "object" && value !== null && /^[a-z]/.test(name);

/** Classes, enums and functions of a namespace, nested namespaces included. */
function valuesOf(ns: Namespace, path: string): Map<unknown, string> {
  const values = new Map<unknown, string>();
  for (const [name, value] of Object.entries(ns)) {
    if (isNamespace(name, value)) {
      valuesOf(value, `${path}.${name}`).forEach((p, v) => values.set(v, p));
    } else {
      values.set(value, `${path}.${name}`);
    }
  }
  return values;
}

const { compute, storage, notify, edge, encryption, cloudwatch } = aws;
const categories = { compute, storage, notify, edge, encryption, cloudwatch };

describe("service aliases", () => {
  test("alias and category namespace expose the same class", () => {
    expect(aws.apigateway.RestApi).toBe(aws.compute.RestApi);
    expect(aws.lambda.LambdaFunction).toBe(aws.compute.LambdaFunction);
    expect(aws.dynamodb.Table).toBe(aws.storage.Table);
    expect(aws.ecs.Cluster).toBe(aws.compute.ecs.Cluster);
  });

  test("instances and types are interchangeable", () => {
    const stack = new aws.AwsStack(Testing.stubVersion(new App()), "Stack");
    const queue: aws.notify.Queue = new aws.sqs.Queue(stack, "Queue");
    const same: aws.sqs.IQueue = queue;
    expect(same).toBeInstanceOf(aws.notify.Queue);
    expect(same).toBeInstanceOf(aws.sqs.Queue);
  });

  test("every alias module is exported from the aws namespace", () => {
    for (const [name, ns] of Object.entries(serviceAliases)) {
      expect([name, (aws as Namespace)[name] === ns]).toEqual([name, true]);
    }
  });

  test("aliases only expose types of the category namespaces", () => {
    const known = valuesOf(categories, "aws");
    const unknown = [...valuesOf(serviceAliases, "aws")]
      .filter(([value]) => !known.has(value))
      .map(([, path]) => path);
    expect(unknown).toEqual([]);
  });

  test("every category type has a service-named home", () => {
    // `cloudwatch` is itself the service name of its metric and alarm types.
    const homes = valuesOf({ ...serviceAliases, cloudwatch }, "aws");
    const missing = [...valuesOf(categories, "aws")]
      .filter(([value]) => !homes.has(value))
      .map(([, path]) => path);
    expect(missing).toEqual([]);
  });
});
