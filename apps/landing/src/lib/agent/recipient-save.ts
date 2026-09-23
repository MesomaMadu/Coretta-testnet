import type { TransactionDraft } from "./types";
import type { AccountWalletBindings } from "./wallet-recipient";

const FULL_ADDRESS = /^0x[a-fA-F0-9]{40}$/;

/** An address resolved from a username/email must pass the same ownership checks. */
export function externalRecipientSaveCandidate(
  preview: Pick<TransactionDraft, "action" | "recipient" | "batch" | "destinationChain">,
  bindings: AccountWalletBindings,
  connectedWallet?: string,
): string | null {
  if (preview.batch?.length || preview.action === "swapUSDCtoEURC" || preview.action === "swapEURCtoUSDC") return null;
  const recipient = preview.recipient.trim();
  // Don't offer to save until the account's own managed address is known.
  if (!FULL_ADDRESS.test(recipient) || !bindings.smartWalletAddress || !FULL_ADDRESS.test(bindings.smartWalletAddress)) return null;
  const ownAddresses = [bindings.smartWalletAddress, bindings.boundPrimaryWallet, connectedWallet];
  if (ownAddresses.some((own) => own?.toLowerCase() === recipient.toLowerCase())) return null;
  // The saved-recipient API currently accepts Arc only. Never label a bridge
  // destination on another network as an Arc recipient.
  if (preview.destinationChain && preview.destinationChain !== "Arc_Testnet") return null;
  return recipient;
}
