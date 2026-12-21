import type { ParseResult, TransactionDraft } from "./types";
import { normalizeEdit, paymentEdit, recipientEdit } from "./conversation";
import { validateAmountToken } from "./security";
import { formatMicro, decimalToMicro } from "./multi-send";
import {
  accountWalletPlaceholderFromText,
  displayAccountWalletRecipient,
} from "./wallet-recipient";

export function isTransactionRetryRequest(input: string) {
  const text = input.trim().replace(/[.!?]+$/, "").replace(/^please\s+/i, "");
  return (
    /^(?:retry|re-?try|resend|re-?send|repeat|rerun|re-?run|resubmit|re-?submit|reprocess|re-?process)(?:\s+(?:(?:that|this|the|last|previous|failed)\s+)*(?:transaction|transfer|payment|swap|plan|request))?(?:\s+(?:again|now))?$/i.test(text) ||
    /^(?:try|run|send|submit|do|execute|process)\s+(?:(?:that|this|the|last|previous|failed)\s+)*(?:transaction|transfer|payment|swap|plan|request)?\s*again(?:\s+now)?$/i.test(text) ||
    /^(?:try|run|send|submit|do|execute|process)\s+(?:it|that|this)\s+again(?:\s+now)?$/i.test(text)
  );
}

function clarification(message: string): ParseResult {
  return { ok: false, reason: "ambiguous", requiresClarification: true, message };
}

export function isPendingBridgeRecipientAnswer(
  input: string,
  previous?: TransactionDraft | null,
) {
  if (
    (previous?.action !== "bridgeUSDC" && previous?.action !== "swapAndBridge") ||
    previous.recipient
  ) {
    return false;
  }
  const text = input.trim().replace(/[.!?]+$/, "").replace(/^please\s+/i, "");
  const accountRecipient = accountWalletPlaceholderFromText(text);
  const pendingBatch =
    Boolean(previous.batch?.length) &&
    previous.batch!.every((recipient) => !recipient.name);
  if (pendingBatch) return Boolean(accountRecipient);
  return Boolean(
    accountRecipient ?? text.match(/0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/)?.[0],
  );
}

/** Corrections only produce a new draft. They never authorize execution. */
export function parseTransactionFollowUp(
  input: string,
  previous?: TransactionDraft | null,
): ParseResult | null {
  const text = input.trim().replace(/[.!?]+$/, "").replace(/^please\s+/i, "");
  const retry = isTransactionRetryRequest(text);
  const equalSplit = /^(?:divide|split)\s+(?:(?:it|that|the\s+(?:output|proceeds))\s+)?(in\s+half|equally|evenly)(?:\s+(?:between|among|across)\s+(?:them|those\s+(?:addresses|wallets|recipients)))?(?:\s+and\s+(?:send|transfer)\s+(?:it|that|them))?(?:\s+then)?$/i.exec(text);
  const continuePlan = /^(?:(?:go\s+ahead\s+and\s+)?(?:proceed|continue)|send\s+it)(?:\s+(?:then|please))?$/i.test(text);
  const swapRevision = /^(?:swap|convert)\s+(\d+(?:\.\d+)?)\s*(USDC|EURC)\s+(?:to|into)\s+(USDC|EURC)\s+and\s+(?:proceed|continue)(?:\s+(?:then|please))?$/i.exec(text);
  const pendingBridgeRecipient =
    (previous?.action === "bridgeUSDC" || previous?.action === "swapAndBridge") &&
    !previous.recipient &&
    !previous.batch?.length;
  const pendingBridgeBatchRecipient =
    previous?.action === "bridgeUSDC" &&
    !previous.recipient &&
    Boolean(previous.batch?.length) &&
    previous.batch!.every((recipient) => !recipient.name);
  const standalone = /^(?:send|pay|transfer|swap|convert|exchange|bridge|move|route|split)\b/i.test(text);
  const accountBridgeRecipient = standalone ? null : accountWalletPlaceholderFromText(text);
  const bridgeRecipient = standalone ? null : pendingBridgeRecipient
    ? accountBridgeRecipient ??
      text.match(/0x[a-fA-F0-9]{40}(?![a-fA-F0-9])/)?.[0] ??
      null
    : pendingBridgeBatchRecipient
      ? accountBridgeRecipient
    : null;
  const edit = normalizeEdit(text);
  const recipient = recipientEdit(edit);
  const details = paymentEdit(edit);
  if (previous && !previous.batch?.length && (previous.action === "sendUSDC" || previous.action === "sendEURC") &&
      (recipient || details)) {
    const asset = (details?.asset ?? previous.asset) as "USDC" | "EURC";
    const amount = details?.amount ?? previous.amount;
    if (!validateAmountToken(amount)) return clarification("Please enter a positive amount up to 100 with at most six decimals.");
    if (details?.network || (asset === "EURC" && previous.sourceChain && previous.sourceChain !== "Arc_Testnet"))
      return clarification("Please restate the send with the final network, token, amount and recipient.");
    const target = recipient ?? previous.recipient;
    return { ok: true, preview: { ...freshDraft(previous), amount, asset, recipient: target,
      action: asset === "USDC" ? "sendUSDC" : "sendEURC", totalAmount: undefined,
      recipientIdentity: recipient ? undefined : previous.recipientIdentity,
      steps: [{ id: "send", label: "Send payment", detail: asset + " to " + target, kind: "send" }] } };
  }
  const amountEdit = /^(?:make (?:it|that|the amount)|change (?:it|that|the amount) to|use|i meant|send|swap|bridge)\s+(\d+(?:\.\d+)?)(?:\s+(USDC|EURC))?$/i.exec(edit);
  if (amountEdit) {
    if (/^bridge\b/i.test(edit) && previous?.action !== "bridgeUSDC") return clarification("Which source and destination networks should I bridge between?");
    if (/^swap\b/i.test(edit) && !previous?.action.startsWith("swap")) return clarification("Which token should you receive?");
    if (/^send\b/i.test(edit) && previous && !previous.action.startsWith("send")) return clarification("Who should receive it?");
    if (!previous) return clarification("Which payment should I change? State its amount, asset, and recipient or destination.");
    if (previous.bridgeOperationId || previous.bridgeBatchId) return clarification("A submitted bridge's amount can't be edited. Check its receipt before preparing a separate payment.");
    if (!validateAmountToken(amountEdit[1])) return clarification("Use a positive amount with up to six decimals, within the payment limit.");
    if (amountEdit[2] && amountEdit[2].toUpperCase() !== previous.asset) return clarification("That also changes the token. Please state the full updated payment so I don't reuse the wrong route.");
    if (previous.batch?.length) return clarification("Should that be the new batch total or the amount for each recipient?");
    if (previous.action === "swapAndSend" || previous.action === "swapAndBridge") return clarification("Should that change the swap input or the amount sent afterward?");
    const amount = formatMicro(decimalToMicro(amountEdit[1])!);
    return { ok: true, preview: { ...freshDraft(previous), amount } };
  }
  if (!retry && !equalSplit && !continuePlan && !swapRevision && !bridgeRecipient) return null;

  // A complete, standalone swap remains valid without a pending recipient plan.
  if (swapRevision && previous?.action !== "swapAndSend") return null;
  if (!previous) {
    return clarification(
      retry
        ? "I don't have a failed transaction in this session that is safe to retry. Open Activity and name the failed transfer, or restate its amount, asset, and recipient."
        : "There isn't an unfinished plan to change. Tell me the amount, asset, and recipients so I can prepare a new preview.",
    );
  }

  const draft = freshDraft(previous);
  if (
    bridgeRecipient &&
    (draft.action === "bridgeUSDC" || draft.action === "swapAndBridge")
  ) {
    const recipientLabel = displayAccountWalletRecipient(bridgeRecipient);
    if (pendingBridgeBatchRecipient && draft.batch?.length) {
      const destinationLabels = [
        ...new Set(
          draft.batch.map(
            (recipient) =>
              recipient.destinationChainLabel ?? recipient.destinationChain,
          ),
        ),
      ];
      const chainCount = destinationLabels.length;
      return {
        ok: true,
        preview: {
          ...draft,
          recipient: `${chainCount} chains`,
          destinationChainLabel: `${chainCount} destination chains`,
          executionPath: `CCTP across ${chainCount} chains`,
          batch: draft.batch.map((recipient) => ({
            ...recipient,
            name: bridgeRecipient,
            displayAddress: recipientLabel,
            identityType: "address" as const,
          })),
          steps: [
            {
              id: "bridge-batch",
              label: `Bridge across ${chainCount} chains`,
              detail: `${draft.batch.length} locked CCTP transfers to ${recipientLabel}`,
              kind: "bridge",
            },
          ],
        },
      };
    }
    return {
      ok: true,
      preview: {
        ...draft,
        recipient: bridgeRecipient,
        steps: [
          ...(draft.action === "swapAndBridge"
            ? draft.steps.filter((step) => step.kind === "swap")
            : []),
          {
            id: "bridge",
            label: `Bridge USDC to ${draft.destinationChainLabel ?? draft.destinationChain}`,
            detail: `Mint to ${recipientLabel}`,
            kind: "bridge",
          },
        ],
      },
    };
  }
  if (retry) {
    const bridgeRecovery =
      draft.action === "bridgeUSDC" &&
      (draft.bridgeOperationId || draft.bridgeBatchId);
    return {
      ok: true,
      preview: {
        ...draft,
        ...(bridgeRecovery
          ? {
              steps: [
                {
                  id: "bridge-recovery",
                  label: draft.bridgeBatchId
                    ? `Resume failed CCTP legs to ${draft.destinationChainLabel ?? draft.destinationChain}`
                    : `Resume CCTP transfer to ${draft.destinationChainLabel ?? draft.destinationChain}`,
                  detail: draft.bridgeBatchId
                    ? "Retry only recoverable failed legs in the recorded batch"
                    : "Continue from the first incomplete CCTP step",
                  kind: "bridge" as const,
                },
              ],
              riskWarning:
                "This resumes the recorded CCTP operation. It does not burn the source USDC a second time.",
            }
          : {}),
        batch: draft.batch?.map((recipient) => ({ ...recipient })),
        estimatedBridgeFee: undefined,
      },
    };
  }
  if (equalSplit) {
    if (draft.action !== "swapAndSend" || !draft.batch || draft.batch.length < 2) {
      return clarification("Which recipients should share the swap output? List their addresses and I'll prepare an even split for review.");
    }
    if (/half/i.test(equalSplit[1]) && draft.batch.length !== 2) {
      return clarification(`There are ${draft.batch.length} recipients in this plan. Say “split it equally” to share the output among all of them, or name the two recipients who should receive half each.`);
    }
    return {
      ok: true,
      preview: {
        ...draft,
        allocation: "equal-output",
        totalAmount: undefined,
        batch: draft.batch.map((recipient) => ({ ...recipient, amount: "0" })),
      },
    };
  }

  if (swapRevision) {
    if (!validateAmountToken(swapRevision[1])) {
      return clarification("Use a positive swap amount with at most six decimal places, within the existing transaction limit.");
    }
    if (swapRevision[2].toUpperCase() !== draft.asset || swapRevision[3].toUpperCase() !== draft.receiveAsset) {
      return clarification("That changes the assets in the unfinished payment plan. State the new swap and recipient amounts together so I can prepare the correct preview.");
    }
    draft.amount = swapRevision[1];
  }

  return {
    ok: true,
    preview: {
      ...draft,
      ...(draft.allocation === "equal-output" ? { totalAmount: undefined } : {}),
      batch: draft.batch?.map((recipient) => ({ ...recipient })),
    },
  };
}

/** Draft edits invalidate quotes. Recorded bridge identifiers remain available only for recovery. */
function freshDraft(previous: TransactionDraft): TransactionDraft {
  const { receiveAmount: _output, quotedAt: _time, quoteStatus: _status,
    swapQuoteToken: _swapQuote, bridgeQuoteToken: _bridgeQuote, sendQuoteToken: _sendQuote, quoteExpiresAt: _expiry,
    minimumReceiveAmount: _minimum, estimatedBridgeFee: _bridgeFee, transactionFee: _fee,
    ...draft } = previous;
  return { ...draft, batch: draft.batch?.map(({ quoteToken: _quote, ...recipient }) => ({ ...recipient })) };
}
