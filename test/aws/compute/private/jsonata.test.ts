// https://github.com/aws/aws-cdk/blob/v2.263.0/packages/aws-cdk-lib/aws-stepfunctions/test/private/jsonata.test.ts

import { Token } from "cdktn";
import {
  escapeJsonataExpressions,
  findJsonataExpressions,
  isValidJsonataExpression,
  keepVerbatim,
} from "../../../../src/aws/compute/private/jsonata";

describe("jsonata", () => {
  describe("isValidJsonataExpression", () => {
    test("should return true for valid expressions", () => {
      expect(isValidJsonataExpression("{% $value %}")).toBe(true);
      expect(isValidJsonataExpression("{%$.some.field%}")).toBe(true);
      expect(
        isValidJsonataExpression(`{%
        $someFunction();
      %}`),
      ).toBe(true);
    });

    test("should return false for invalid expressions", () => {
      expect(isValidJsonataExpression("$value")).toBe(false);
      expect(isValidJsonataExpression("{$value%}")).toBe(false);
      expect(isValidJsonataExpression("{% $value }")).toBe(false);
      expect(isValidJsonataExpression("some random string")).toBe(false);
    });

    describe("findJsonataExpressions", () => {
      test("finds all valid JSONata expressions and ignores invalid/other types", () => {
        const input = [
          "{% $expr1 %}",
          "not an expr",
          null,
          123,
          { a: "{% $expr2 %}", b: ["{% $expr3 %}", { c: "{% $expr4 %}" }] },
          `{%
            $expr5
          %}`,
          { d: "{$invalid%}" },
        ];

        const result = findJsonataExpressions(input);
        expect(Array.from(result)).toEqual([
          "{% $expr1 %}",
          "{% $expr2 %}",
          "{% $expr3 %}",
          "{% $expr4 %}",
          `{%
            $expr5
          %}`,
        ]);
      });
    });
  });
});

describe("escapeJsonataExpressions", () => {
  test("escapes Terraform template sequences in JSONata expressions", () => {
    expect(escapeJsonataExpressions('{%{"a":1}%}')).toBe('{%%{"a":1}%}');
    expect(escapeJsonataExpressions("{% ${ $x } %}")).toBe("{% $${ $x } %}");
    expect(
      escapeJsonataExpressions({ a: [{ b: "{% '${x}%{y}' %}" }] }),
    ).toEqual({ a: [{ b: "{% '$${x}%%{y}' %}" }] });
  });

  test("takes $${ and %%{ literally", () => {
    expect(escapeJsonataExpressions('{% $${"a":1} %}')).toBe(
      '{% $$${"a":1} %}',
    );
    expect(escapeJsonataExpressions('{% 5 %%{"a":1}.a %}')).toBe(
      '{% 5 %%%{"a":1}.a %}',
    );
  });

  test("keeps verbatim states", () => {
    const state = keepVerbatim({ a: "{% ${aws_x.y.arn} %}" });
    expect(escapeJsonataExpressions({ States: { state } })).toStrictEqual({
      States: { state: { a: "{% ${aws_x.y.arn} %}" } },
    });
  });

  test("keeps tokens and resolvables", () => {
    const token = Token.asString({ Ref: "x" });
    const expression = `{% '${token}' %}`;
    expect(expression).toContain("${TfToken[");
    expect(escapeJsonataExpressions(expression)).toBe(expression);

    const resolvable = Token.asAny("${x}");
    expect(escapeJsonataExpressions({ a: resolvable }).a).toBe(resolvable);
  });

  test("keeps everything that is not a JSONata expression", () => {
    const value = {
      "a.$": "$.a",
      ref: "${aws_x.y.arn}",
      directive: "%{if true}",
      n: 1,
      b: false,
      nothing: null,
      missing: undefined,
      list: ["$.x", null],
    };
    expect(escapeJsonataExpressions(value)).toStrictEqual(value);
  });
});
