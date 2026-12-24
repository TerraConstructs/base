// https://github.com/aws/aws-cdk/blob/v2.263.0/packages/aws-cdk-lib/aws-stepfunctions/lib/states/state.ts

import { QueryLanguage } from "../types";

/**
 * The query language that applies to a state.
 *
 * Kept out of states/state.ts because every runtime value exported there
 * becomes public API of the compute module.
 *
 * @internal
 */
export function _getActualQueryLanguage(
  topLevelQueryLanguage?: QueryLanguage,
  stateLevelQueryLanguage?: QueryLanguage,
) {
  return (
    stateLevelQueryLanguage ?? topLevelQueryLanguage ?? QueryLanguage.JSON_PATH
  );
}
