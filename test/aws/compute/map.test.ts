import { Testing } from "cdktn";
import { render } from "./private/render-util";
import { compute, AwsStack } from "../../../src/aws";

describe("Map State", () => {
  describe("State Machine With Map State", () => {
    let stack: AwsStack;
    beforeEach(() => {
      // GIVEN
      const app = Testing.app();
      stack = new AwsStack(app);
    });
    test("simple", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        parameters: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.iterator(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            Parameters: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            Iterator: {
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and MaxConcurrencyPath", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrencyPath: compute.JsonPath.stringAt("$.maxConcurrencyPath"),
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        parameters: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.iterator(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            Parameters: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            Iterator: {
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrencyPath: "$.maxConcurrencyPath",
          },
        },
      });
    });

    test("and ResultSelector", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        resultSelector: {
          buz: "buz",
          baz: compute.JsonPath.stringAt("$.baz"),
        },
      });
      map.iterator(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "Map State",
        States: {
          "Map State": {
            Type: "Map",
            End: true,
            Iterator: {
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
            ResultSelector: {
              buz: "buz",
              "baz.$": "$.baz",
            },
          },
        },
      });
    });

    test("and Item Processor", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        parameters: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            Parameters: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "INLINE",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and Item Selector", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            ItemSelector: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "INLINE",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and Item Processor in distributed mode", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        parameters: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"), {
        mode: compute.ProcessorMode.DISTRIBUTED,
        executionType: compute.ProcessorType.STANDARD,
      });

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            Parameters: {
              foo: "foo",
              "bar.$": "$.bar",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "DISTRIBUTED",
                ExecutionType: "STANDARD",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("and Jsonata Item Selector", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        jsonataItemSelector: '{% {"foo": "foo", "bar": $states.input.bar} %}',
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            ItemSelector: '{% {"foo": "foo", "bar": $states.input.bar} %}',
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "INLINE",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("using JSONata", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        items: compute.ProvideItems.jsonata("{% $inputForMap %}"),
        itemSelector: {
          foo: "foo",
          bar: "{% $bar %}",
        },
        queryLanguage: compute.QueryLanguage.JSONATA,
        assign: {},
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            Assign: {},
            QueryLanguage: "JSONata",
            End: true,
            ItemSelector: {
              foo: "foo",
              bar: "{% $bar %}",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "INLINE",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            Items: "{% $inputForMap %}",
            MaxConcurrency: 1,
          },
        },
      });
    });

    test("using JSONata static method with Catch method", () => {
      // WHEN
      const map = compute.Map.jsonata(stack, "Map State", {
        stateName: "My-Map-State",
        maxConcurrency: 1,
        items: compute.ProvideItems.jsonata("{% $inputForMap %}"),
        itemSelector: {
          foo: "foo",
          bar: "{% $bar %}",
        },
        assign: {},
      }).addCatch(
        compute.Fail.jsonPath(stack, "failed", {
          error: "ErrorHappened",
          cause: "We got stuck",
        }),
        {
          outputs: "$states.errorOutput",
        },
      );
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            Assign: {},
            Catch: [
              {
                ErrorEquals: ["States.ALL"],
                Next: "failed",
                Output: "$states.errorOutput",
              },
            ],
            QueryLanguage: "JSONata",
            End: true,
            ItemSelector: {
              foo: "foo",
              bar: "{% $bar %}",
            },
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "INLINE",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            Items: "{% $inputForMap %}",
            MaxConcurrency: 1,
          },
          failed: {
            Type: "Fail",
            Error: "ErrorHappened",
            Cause: "We got stuck",
          },
        },
      });
    });

    test("and jsonataMaxConcurrency", () => {
      // WHEN
      const map = new compute.Map(stack, "Map State", {
        stateName: "My-Map-State",
        jsonataMaxConcurrency: "{% $states.input.maxConcurrency %}",
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(stack, "Pass State"));

      // THEN
      expect(render(stack, map)).toStrictEqual({
        StartAt: "My-Map-State",
        States: {
          "My-Map-State": {
            Type: "Map",
            End: true,
            ItemProcessor: {
              ProcessorConfig: {
                Mode: "INLINE",
              },
              StartAt: "Pass State",
              States: {
                "Pass State": {
                  Type: "Pass",
                  End: true,
                },
              },
            },
            ItemsPath: "$.inputForMap",
            MaxConcurrency: "{% $states.input.maxConcurrency %}",
          },
        },
      });
    });
  });

  test("synth is successful with iterator", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State"));
      return map;
    });

    Testing.synth(stack, true);
  });

  test("synth is successful with item processor and inline mode", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"));
      return map;
    });

    Testing.synth(stack, true);
  });

  test("synth is successful with item selector", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"));
      return map;
    });

    Testing.synth(stack, true);
  });

  test("synth is successful with item processor and distributed mode", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"), {
        mode: compute.ProcessorMode.DISTRIBUTED,
        executionType: compute.ProcessorType.STANDARD,
      });
      return map;
    });

    Testing.synth(stack, true);
  });

  test("fails in synthesis if iterator and item processor are missing", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Map state must either have a non-empty iterator or a non-empty item processor/,
    );
  });

  test("fails in synthesis if both iterator and item processor are defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State 1"));
      map.itemProcessor(new compute.Pass(s, "Pass State 2"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Map state cannot have both an iterator and an item processor/,
    );
  });

  test("fails in synthesis if parameters and item selector are defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        parameters: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
        itemSelector: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Map state cannot have both parameters and an item selector/,
    );
  });

  test("fails in synthesis if distributed mode and execution type is not defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"), {
        mode: compute.ProcessorMode.DISTRIBUTED,
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /You must specify an execution type for the distributed Map workflow/,
    );
  });

  test("fails in synthesis when maxConcurrency is a float", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1.2,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /maxConcurrency has to be a positive integer/,
    );
  });

  test("fails in synthesis when maxConcurrency is a negative integer", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: -1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /maxConcurrency has to be a positive integer/,
    );
  });

  test("fails in synthesis when maxConcurrency is too big to be an integer", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: Number.MAX_VALUE,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /maxConcurrency has to be a positive integer/,
    );
  });

  test("fails in synthesis when maxConcurrency and maxConcurrencyPath are both defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        maxConcurrencyPath: compute.JsonPath.stringAt("$.maxConcurrencyPath"),
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Provide either `maxConcurrency` or `maxConcurrencyPath`, but not both/,
    );
  });

  test("does not fail synthesis when maxConcurrency is a jsonPath", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: compute.JsonPath.numberAt("$.maxConcurrency"),
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.iterator(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).not.toThrow();
  });

  test("isPositiveInteger is false with negative number", () => {
    expect(compute.isPositiveInteger(-1)).toEqual(false);
  });

  test("isPositiveInteger is false with decimal number", () => {
    expect(compute.isPositiveInteger(1.2)).toEqual(false);
  });

  test("isPositiveInteger is false with a value greater than safe integer", () => {
    const valueToTest = Number.MAX_SAFE_INTEGER + 1;
    expect(compute.isPositiveInteger(valueToTest)).toEqual(false);
  });

  test("isPositiveInteger is true with 0", () => {
    expect(compute.isPositiveInteger(0)).toEqual(true);
  });

  test("isPositiveInteger is true with 10", () => {
    expect(compute.isPositiveInteger(10)).toEqual(true);
  });

  test("isPositiveInteger is true with max integer value", () => {
    expect(compute.isPositiveInteger(Number.MAX_SAFE_INTEGER)).toEqual(true);
  });

  test("fails in synthesis if parameters and jsonata item selector are defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        parameters: {
          foo: "foo",
          bar: compute.JsonPath.stringAt("$.bar"),
        },
        jsonataItemSelector: '{% { "foo": "foo", "bar": $states.input.bar } %}',
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Map state cannot have both parameters and an item selector/,
    );
  });

  test("fails in synthesis if jsonata item selector is not a JSONata expression", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 1,
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
        jsonataItemSelector: "Invalid expression",
      });

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /The `jsonataItemSelector` property must be a valid JSONata expression/,
    );
  });

  test("fails in synthesis if jsonataMaxConcurrency is not a valid JSONata expression", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        jsonataMaxConcurrency: "Invalid expression",
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /The `jsonataMaxConcurrency` property must be a valid JSONata expression/,
    );
  });

  test("fails in synthesis when maxConcurrency and jsonataMaxConcurrency are both defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrency: 10,
        jsonataMaxConcurrency: "{% $states.input.maxConcurrency %}",
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Provide either `maxConcurrency` or `jsonataMaxConcurrency`, but not both/,
    );
  });

  test("fails in synthesis when maxConcurrencyPath and jsonataMaxConcurrency are both defined", () => {
    const stack = createStackWithMap((s) => {
      const map = new compute.Map(s, "Map State", {
        maxConcurrencyPath: compute.JsonPath.stringAt("$.maxConcurrencyPath"),
        jsonataMaxConcurrency: "{% $states.input.maxConcurrency %}",
        itemsPath: compute.JsonPath.stringAt("$.inputForMap"),
      });
      map.itemProcessor(new compute.Pass(s, "Pass State"));

      return map;
    });

    expect(() => Testing.synth(stack, true)).toThrow(
      /Provide either `maxConcurrencyPath` or `jsonataMaxConcurrency`, but not both/,
    );
  });

  test("items from JSON array", () => {
    // GIVEN
    const jsonArray = [1, "{% $two %}", 3];

    // WHEN
    const items = compute.ProvideItems.jsonArray(jsonArray);

    // THEN
    expect(items).toEqual({
      items: [1, "{% $two %}", 3],
    });
  });

  test("items from JSONata expression", () => {
    // GIVEN
    const jsonataExpression = "{% $items %}";

    // WHEN
    const items = compute.ProvideItems.jsonata(jsonataExpression);

    // THEN
    expect(items).toEqual({
      items: "{% $items %}",
    });
  });
});

// function render(sm: compute.IChainable) {
//   return new cdk.Stack().resolve(
//     new compute.StateGraph(sm.startState, "Test Graph").toGraphJson(),
//   );
// }

function createStackWithMap(mapFactory: (stack: AwsStack) => compute.Map) {
  const app = Testing.app();
  const stack = new AwsStack(app);
  const map = mapFactory(stack);
  new compute.StateGraph(map, "Test Graph");
  return stack;
}
