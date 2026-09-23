export const UNKNOWN_EXECUTION_MESSAGE =
  "The provider hasn't confirmed the outcome. Funds may have moved. Check this operation in Activity before submitting another payment.";

/** A transport exception is not evidence that an onchain transaction failed. */
export function unknownExecution(operationId: string) {
  return {
    ok: false as const, operationId, state: "unknown" as const,
    code: "EXECUTION_OUTCOME_UNKNOWN", recoverable: false,
    message: UNKNOWN_EXECUTION_MESSAGE,
  };
}
