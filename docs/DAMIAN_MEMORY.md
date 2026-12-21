# Damian conversation, history, and saved recipients

## Account boundary

Persistent Damian data is scoped to the authenticated Coretta `User.id`. An
`AiActor` is derived from that ID with a keyed, non-reversible hash. A currently
connected email address or wallet address is never used as the persistent memory
owner by itself.

## Sources of truth

- `Transfer` remains the financial source of truth.
- `SavedRecipient` stores user-confirmed labels and Arc Testnet addresses.
- `AiMemory` remains conversational preference storage.
- Saved recipients and conversation memory never authorize a payment.

Damian receives narrowly scoped API results. It does not receive unrestricted
database access or a complete transaction history.

## Independent controls

The Damian Memory settings expose independent controls for:

- personalized conversations;
- transaction-history access;
- saved-recipient lookup.

Turning off history access does not delete transfers. Turning off saved
recipients prevents conversational lookup but does not delete saved records.
Clearing conversational memory does not delete transactions or saved recipients.

## Saved-recipient rules

An address is saved only after an explicit confirmation request containing the
exact address, label, and Arc Testnet network. Labels are descriptions supplied
by the user. They do not prove real-world identity or wallet ownership.

Damian matches the full label after normalizing case, whitespace and Unicode.
Partial matches cannot select a wallet. If the label has multiple addresses,
Damian asks for the exact address even when one address is marked preferred.

Deleting a saved recipient is a soft delete. Historical transfers remain intact.

## Draft recovery and cancellation

A draft lasts up to 30 minutes. A shorter quote deadline also limits the
preview. Editing the amount, asset or recipient requires a fresh preview.
A retry is available only for the current failed task in the same session.

With memory enabled, the browser stores the latest acknowledged user message
ID for an unfinished instruction. It clears this checkpoint before the next
write. Recovery requires a matching ID in the active conversation, so an
unsaved cancellation, a different browser or missing local storage requires a
fresh instruction. Replaying chat history never restores payment approval.

## Transaction integration

Saved-recipient resolution feeds the existing remittance request. The existing
preview, server policy, wallet authorization, signature, Circle or bundler
execution, reconciliation, and settlement pipeline remains in control.

The selected `USDC` or `EURC` asset is included in the signed remittance intent,
stored on `Transfer`, and mapped to the canonical Arc Testnet token contract.
Both assets use six decimal places. Arc chain ID `5042002` remains mandatory for
wallet-signed requests.

## Optional server conversation model

The API can call xAI's Responses API when `XAI_API_KEY` is configured. The model
has no transaction or database tools. Wallet addresses, email addresses, phone
numbers, and bearer tokens are redacted from model context. Financial facts come
from Coretta's deterministic APIs.

The interpreter can use redacted conversation context to understand wording.
Payment fields must match the current message. To review a validated suggestion,
reply “preview that” on the next turn. The local parser, recipient checks,
quote requirements and explicit approval still apply.

Required server-only configuration:

```env
XAI_API_KEY=<secret>
XAI_MODEL=grok-4.3
```

Do not expose `XAI_API_KEY` through a `NEXT_PUBLIC_` variable. Without the key,
Damian safely falls back to deterministic local responses.

## Encryption key compatibility

Existing encrypted Damian messages currently use the server session secret as
the fallback encryption key because a dedicated `AI_MEMORY_KEY` was not present
when they were written. Do not set a new key on an active deployment without a
planned data re-encryption and dual-key rollout, or older messages will become
unreadable.
