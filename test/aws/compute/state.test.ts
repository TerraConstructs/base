import { sfnStateMachine } from "@cdktn/provider-aws";
import { Testing } from "cdktn";
import "cdktn/lib/testing/adapters/jest";
import { FakeTask } from "./fake-task";
import { innerJson } from "./private/render-util";
import { AwsStack } from "../../../src/aws";
import {
  DefinitionBody,
  Condition,
  INextable,
  JsonPath,
  QueryLanguage,
  State,
  StateMachine,
} from "../../../src/aws/compute";

test("JsonPath.DISCARD can be used to discard a state's output", () => {
  // GIVEN
  const app = Testing.app();
  const stack = new AwsStack(app);
  const task = new FakeTask(stack, "my-state", {
    inputPath: JsonPath.DISCARD,
    outputPath: JsonPath.DISCARD,
    resultPath: JsonPath.DISCARD,
  });
  new StateMachine(stack, "state-machine", {
    definitionBody: DefinitionBody.fromChainable(task),
  });

  // THEN
  // Do prepare run to resolve all Terraform resources
  stack.prepareStack();
  const synthesized = Testing.synth(stack);
  // expect(synthesized).toMatchSnapshot();
  expect(
    innerJson(synthesized, sfnStateMachine.SfnStateMachine, {
      id: "state-machine_3BB5DA23",
      field: "definition",
    }),
  ).toMatchObject({
    States: {
      "my-state": {
        InputPath: null,
        OutputPath: null,
        ResultPath: null,
      },
    },
  });
});

describe("State base renderers", () => {
  class TestState extends State {
    public readonly endStates: INextable[] = [];

    public toStateJson(topLevelQueryLanguage?: QueryLanguage): object {
      return {
        ...this.renderQueryLanguage(topLevelQueryLanguage),
        ...this.renderChoices(topLevelQueryLanguage),
        ...this.renderRetryCatch(topLevelQueryLanguage),
        ...this.renderInputOutput(),
        ...this.renderAssign(topLevelQueryLanguage),
      };
    }
  }

  class TransitioningState extends TestState {
    public connect(next: State, condition: Condition, assigned: any) {
      const options = { assign: { v: assigned }, outputs: "out" };
      this.addChoice(condition, next, options);
      this._addCatch(next, options);
    }
  }

  test("JSONata state renders Arguments, Output and Assign as is", () => {
    const stack = new AwsStack(Testing.app());
    const next = new TestState(stack, "Next", {});
    const state = new TransitioningState(stack, "State", {
      queryLanguage: QueryLanguage.JSONATA,
      arguments: { a: "{% $a %}" },
      outputs: "{% $states.input %}",
      assign: { x: "{% $x %}" },
    });
    state.connect(next, Condition.jsonata("{% $ok %}"), "{% $v %}");

    expect(state.toStateJson()).toEqual({
      QueryLanguage: "JSONata",
      Arguments: { a: "{% $a %}" },
      Output: "{% $states.input %}",
      Assign: { x: "{% $x %}" },
      Choices: [
        {
          Condition: "{% $ok %}",
          Output: "out",
          Assign: { v: "{% $v %}" },
          Next: "Next",
        },
      ],
      Catch: [
        {
          ErrorEquals: ["States.ALL"],
          Output: "out",
          Assign: { v: "{% $v %}" },
          Next: "Next",
        },
      ],
    });
  });

  test("JSONPath state renders paths in Assign and ignores transition outputs", () => {
    const stack = new AwsStack(Testing.app());
    const next = new TestState(stack, "Next", {});
    const state = new TransitioningState(stack, "State", {
      assign: { x: JsonPath.stringAt("$.x") },
    });
    state.connect(
      next,
      Condition.stringEquals("$foo", "bar"),
      JsonPath.stringAt("$foo"),
    );

    expect(state.toStateJson()).toEqual({
      Assign: { "x.$": "$.x" },
      Choices: [
        {
          Variable: "$foo",
          StringEquals: "bar",
          Assign: { "v.$": "$foo" },
          Next: "Next",
        },
      ],
      Catch: [
        {
          ErrorEquals: ["States.ALL"],
          Assign: { "v.$": "$foo" },
          Next: "Next",
        },
      ],
    });
  });
});
