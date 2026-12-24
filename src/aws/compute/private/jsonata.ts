// https://github.com/aws/aws-cdk/blob/v2.263.0/packages/aws-cdk-lib/aws-stepfunctions/lib/private/jsonata.ts

export const isValidJsonataExpression = (expression: string) =>
  /^{%(.*)%}$/s.test(expression);

export const findJsonataExpressions = (value: any): Set<string> => {
  const recursive = (v: any): string[] => {
    if (typeof v === "string" && isValidJsonataExpression(v)) {
      return [v];
    } else if (v === null) {
      return [];
    } else if (Array.isArray(v)) {
      return v.flatMap(recursive);
    } else if (typeof v === "object") {
      return Object.values(v).flatMap(recursive);
    } else {
      return [];
    }
  };
  return new Set(recursive(value));
};

const verbatimStates = new WeakSet<object>();

/**
 * Exclude a rendered state from `escapeJsonataExpressions`.
 *
 * The Amazon States Language of a CustomState is written by the user and may
 * hold raw Terraform references and hand-written escapes, so it must reach the
 * definition as is.
 */
export const keepVerbatim = <T extends object>(state: T): T => {
  verbatimStates.add(state);
  return state;
};

/**
 * Escape Terraform template sequences inside JSONata expressions.
 *
 * Terraform evaluates the state machine definition as a string template, so a
 * literal `${` or `%{` in a JSONata expression (for example the object literal
 * in `{%{"a": 1}%}`) must be written as `$${` or `%%{`.
 *
 * CDKTN token markers are kept, as are all strings that are not JSONata
 * expressions. Everything else is taken literally: `$${` is valid JSONata (a
 * group-by on `$$`), so it is not read as an escape, and a Terraform reference
 * must be a token.
 */
export const escapeJsonataExpressions = (value: any): any => {
  if (typeof value === "string") {
    return isValidJsonataExpression(value)
      ? value
          .replace(/\$\{(?!TfToken\[)/g, () => "$${")
          .replace(/%\{/g, () => "%%{")
      : value;
  }
  if (Array.isArray(value)) {
    return value.map(escapeJsonataExpressions);
  }
  // Only plain objects are copied: resolvables must keep their prototype.
  if (
    value !== null &&
    typeof value === "object" &&
    !verbatimStates.has(value) &&
    Object.getPrototypeOf(value) === Object.prototype &&
    typeof value.resolve !== "function"
  ) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, escapeJsonataExpressions(v)]),
    );
  }
  return value;
};
