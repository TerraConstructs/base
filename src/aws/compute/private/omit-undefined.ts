/**
 * Drop the keys whose value is undefined.
 *
 * `toStateJson()` must not gain keys for features that a state does not use.
 */
export function omitUndefined(obj: { [key: string]: any }): {
  [key: string]: any;
} {
  return Object.fromEntries(
    Object.entries(obj).filter(([_, value]) => value !== undefined),
  );
}
