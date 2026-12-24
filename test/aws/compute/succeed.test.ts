import { Testing } from "cdktn";
import { render } from "./private/render-util";
import { compute, AwsStack } from "../../../src/aws";

describe("Succeed State", () => {
  test("Succeed State using JSONata", () => {
    // GIVEN
    const stack = new AwsStack(Testing.app());

    // WHEN
    const definition = compute.Succeed.jsonata(stack, "JSONataSucceed", {
      outputs: { foo: "{% $states.input.foo %}" },
    });

    // THEN
    expect(render(stack, definition)).toStrictEqual({
      StartAt: "JSONataSucceed",
      States: {
        JSONataSucceed: {
          Type: "Succeed",
          QueryLanguage: "JSONata",
          Output: { foo: "{% $states.input.foo %}" },
        },
      },
    });
  });
});
