import { Testing } from "cdktn";
import { render } from "./private/render-util";
import { compute, AwsStack } from "../../../src/aws";

const gridUUID = "a123e456-e89b-12d3";
describe("Parallel State", () => {
  let stack: AwsStack;
  beforeEach(() => {
    // GIVEN
    stack = new AwsStack(Testing.app());
  });
  test("State Machine With Parallel State", () => {
    // WHEN
    const parallel = new compute.Parallel(stack, "Parallel State");
    parallel.branch(
      new compute.Pass(stack, "Branch 1", { stateName: "first-pass-state" }),
    );
    parallel.branch(new compute.Pass(stack, "Branch 2"));

    // THEN
    expect(render(stack, parallel)).toStrictEqual({
      StartAt: "Parallel State",
      States: {
        "Parallel State": {
          Type: "Parallel",
          End: true,
          Branches: [
            {
              StartAt: "first-pass-state",
              States: { "first-pass-state": { Type: "Pass", End: true } },
            },
            {
              StartAt: "Branch 2",
              States: { "Branch 2": { Type: "Pass", End: true } },
            },
          ],
        },
      },
    });
  });

  test("State Machine With Parallel State and ResultSelector", () => {
    // WHEN
    const parallel = new compute.Parallel(stack, "Parallel State", {
      resultSelector: {
        buz: "buz",
        baz: compute.JsonPath.stringAt("$.baz"),
      },
    });
    parallel.branch(new compute.Pass(stack, "Branch 1"));

    // THEN
    expect(render(stack, parallel)).toStrictEqual({
      StartAt: "Parallel State",
      States: {
        "Parallel State": {
          Type: "Parallel",
          End: true,
          Branches: [
            {
              StartAt: "Branch 1",
              States: { "Branch 1": { Type: "Pass", End: true } },
            },
          ],
          ResultSelector: {
            buz: "buz",
            "baz.$": "$.baz",
          },
        },
      },
    });
  });

  test("State Machine With Parallel State With Parameters", () => {
    // WHEN
    const parallel = new compute.Parallel(stack, "Parallel State", {
      parameters: {
        staticString: "Static Value",
        staticNumber: 123,
        dynamicValue: compute.JsonPath.stringAt("$.inputField"),
        executionName: compute.JsonPath.executionName,
      },
    });
    parallel.branch(new compute.Pass(stack, "Branch 1"));

    // THEN
    expect(render(stack, parallel)).toStrictEqual({
      StartAt: "Parallel State",
      States: {
        "Parallel State": {
          Type: "Parallel",
          End: true,
          Branches: [
            {
              StartAt: "Branch 1",
              States: { "Branch 1": { Type: "Pass", End: true } },
            },
          ],
          Parameters: {
            staticString: "Static Value",
            staticNumber: 123,
            "dynamicValue.$": "$.inputField",
            "executionName.$": "$$.Execution.Name",
          },
        },
      },
    });
  });

  test("State Machine With Parallel State using JSONata", () => {
    // WHEN
    const parallel = compute.Parallel.jsonata(stack, "Parallel State", {
      outputs: {
        foo: "{% $state.input.result[0] %}",
      },
    });
    parallel.branch(
      compute.Pass.jsonPath(stack, "Branch 1", {
        stateName: "first-pass-state",
      }),
    );
    parallel.branch(compute.Pass.jsonPath(stack, "Branch 2"));

    // THEN
    expect(render(stack, parallel)).toStrictEqual({
      StartAt: "Parallel State",
      States: {
        "Parallel State": {
          Type: "Parallel",
          QueryLanguage: "JSONata",
          End: true,
          Branches: [
            {
              StartAt: "first-pass-state",
              States: { "first-pass-state": { Type: "Pass", End: true } },
            },
            {
              StartAt: "Branch 2",
              States: { "Branch 2": { Type: "Pass", End: true } },
            },
          ],
          Output: {
            foo: "{% $state.input.result[0] %}",
          },
        },
      },
    });
  });
});
