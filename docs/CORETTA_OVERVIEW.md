# Coretta overview
Updated 13 September 2026. App changes still describe the local testing workspace, not a new production release. The six-table RLS security migration has now been applied to the configured Supabase database. GitHub publication, Vercel deployment, and the other feature migrations remain pending.

## What Coretta is and why it exists

Coretta is a conversational stablecoin payment application. Its purpose is to make sending, converting, and moving supported assets between networks easier to understand, while keeping payment details and approval under the user's control. Damian is the conversational interface. Coretta's server, wallet integration, and network providers carry out approved operations.

The current product is testnet-focused. It isn't a bank account, a guarantee of free transfers, or a fully autonomous financial agent.

## How it works

### A beginner's tour

Coretta exists to reduce the number of technical steps involved in a stablecoin payment. You describe what you want, check the details Coretta prepares, and approve the action. A stablecoin is a token designed to track a currency: USDC tracks the US dollar and EURC tracks the euro. These are different assets, and neither is a guaranteed bank deposit. The current Coretta deployment connects to testing networks.

Sending moves a token to another address on the same network. Swapping changes one supported token into another. Bridging moves supported tokens between networks. For example, "send 5 USDC on Base to this email" and "bridge 5 USDC from Base to Arbitrum" describe different actions. Damian must preserve that difference.

Your managed wallet is the blockchain account Coretta prepares for you after sign-in. An email is an identifier, not a blockchain address. When you supply an email, Coretta checks its verified registration and active wallet association. If the lookup fails, it must not claim the account has no wallet. Your sign-in is handled with Privy, and the managed wallet integration uses Circle. Coretta currently retains application-controlled custody, so this is an important trust relationship.

The Dashboard shows balances and recent activity. Chat is where you speak with Damian. Approvals contains incoming payment approval requests. Usage shows usage information, Settings contains your profile and payment settings, and Activity shows recorded actions. On phones the navigation is a horizontal bottom bar with the glass finish. Desktop keeps the dark-purple side rail. Icon animations remain, with reduced-motion preferences respected.

### Using Coretta Guard

Open Settings, then Coretta Guard in your payment settings. Guard is a set of rules the server checks before submitting a payment.

1. Use "Pause new outgoing payments" when you want to stop new submissions. This does not recall a transaction already submitted to a blockchain.
2. Set a maximum amount per payment and separate daily USDC and EURC limits. A limit of 20 EURC means 20 EURC, not $20. You can also limit the number of payments per day. The current test environment has server ceilings of 100 token units per payment, 500 per asset per day, and 50 payments per day.
3. Turn on approved destinations if you only want to send to your own wallets and addresses you explicitly approve. An approved destination combines an address with its network. Saving someone as a contact does not automatically approve them in Guard.
4. Save your changes. Raising limits, unpausing, or approving a destination can require a recent sign-in.

For example, if your per-payment limit is 10 USDC, a 12-USDC payment is blocked before provider submission. Two simultaneous payments also share the same account limit. Coretta reserves their amounts in the database so they cannot both use the same remaining allowance. A payment with an uncertain outcome keeps its reservation until it is resolved, reducing the risk of accidental duplicates.

Guard does not recover stolen credentials, reverse transfers, guarantee a recipient is trustworthy, or replace every fraud or sanctions check.

### Using Smart Arrival

Open Smart Arrival in your payment settings. Choose a Pay ID, receiving network, and supported asset, then save the receiving preference. Create a request for the exact amount you want to receive and share its request link with the sender. Requests expire after 24 hours. Changing your receiving preference invalidates older open requests.

Suppose you request 10 USDC on Base. The sender must send exactly 10 USDC to that destination. If their money is currently on Arc, Coretta can help prepare a bridge into the sender's own Base wallet. The sender reviews that preparation and its fees first. Once the destination funds are available, Coretta prepares a separate final payment of 10 USDC for another confirmation.

The two stages are separate transactions. Cancelling the final payment does not undo a completed bridge or swap. Extra prepared funds stay with the sender. A request is marked paid only after a matching transfer is verified, not because Damian says it succeeded. The current implementation does not automatically calculate and execute every possible conversion route.

### Receipts, recovery, fees, and balances

Receipts show the recorded outcome of a payment. Pending means it is still being tracked. Unknown means Coretta cannot establish the outcome yet, so starting the same payment again could create a duplicate. Continuity saves operation records and reconciles supported provider submissions. Recovery coverage is not complete for every swap, bridge, or multi-stage failure.

Network gas pays for processing on a blockchain. A bridge or conversion may charge additional fees. Sponsorship means another party covers an eligible gas charge, not that every fee on every network disappears. Coretta does not guarantee gas sponsorship for all operations.

USDC balances show readable network names and amounts. Verified chain balances enter the displayed subtotal without counting Arc twice. If a chain cannot be read, its balance remains unknown rather than zero. EURC stays separate from USDC unless an actual conversion is quoted and performed.

### What Damian can and cannot do

Damian can prepare supported sends, swaps, bridges, and batch plans, show verified balances and payment history, check a registered email's wallet association, explain Guard, and help with Smart Arrival requests. You can supply missing details in a follow-up, change an amount, cancel a draft, or refer to the first or second action in a multi-action request.

For example, "bridge 5 USDC on Base to Arbitrum and swap 10.5 EURC to USDC on Arc" is treated as two independent instructions. "Do the first part" selects the bridge for review. It does not authorize both transactions. Existing linked swap-and-send or swap-and-bridge plans retain their dependent stages. Supported batch paths allow up to 20 recipients or legs, not 20 arbitrary token types. Non-Arc direct-send batches still require separate previews.

The conversation layer combines rule-based payment parsing with optional model-based ordinary conversation. The model has no direct transaction tools. Payments go through server checks and confirmation. Generated tests cover 46,080 send phrasings, 23,040 swap phrasings, a 24,192-case bridge corpus plus additional batch cases, and 13,824 mixed-action requests. These are test combinations, not model training or a guarantee that Damian understands every sentence. Unclear amounts, recipients, or networks still require clarification.

Twenty language choices were added to the original English, Spanish, French, Hindi, Chinese, and Japanese: Yoruba, Igbo, Hausa, Nigerian Pidgin, Swahili, Arabic, Portuguese, German, Italian, Dutch, Turkish, Korean, Indonesian, Vietnamese, Thai, Bengali, Urdu, Russian, Ukrainian, and Amharic. These cover the existing translated interface keys and voice locale selection. They do not mean every screen or payment command is fully localized. Arabic and Urdu use right-to-left layout. Voice availability also depends on the browser.

Gateway currently shows separate confirmed and pending unified USDC balances. Depositing and spending through Gateway remain disabled. Coretta Earn powered by Aave remains a proposal and has not been added.

### Architecture in plain language

The Next.js site is the part you see. It sends requests to the Fastify backend. That backend verifies your session, checks Guard, validates the payment and quote, and communicates with wallet and network providers. PostgreSQL, hosted by Supabase in deployment, stores account associations, conversations, approvals, policies, and payment records. Prisma is the code layer used to query that database. Circle supplies the managed-wallet and supported payment integrations, Privy supports sign-in, and the optional xAI integration handles conversational replies.

The extra backend security layer uses a restricted database role for request-time queries. The server binds the verified session's user ID to each database transaction. For the six payment-tracking tables, database rules restrict records to their owner or the relevant payment participants, even when a query forgets its account filter. Approval decisions are limited to the recipient, and only a notification's owner can mark it read. Connections reset their temporary role and user context after each transaction.

This six-table boundary does not make every table tenant-isolated. Other existing workflows still rely on server ownership checks. Explicit background maintenance remains privileged, and compromising the server's administrative database credentials is outside this protection. Startup refuses to proceed if the request role is privileged or RLS is inactive on any of the six protected tables.

The main site and app use Next.js. A Fastify API handles authentication, payment policy, execution, and chat history. Prisma manages PostgreSQL data. Production configuration uses Supabase, while these tests use an isolated local PostgreSQL database. Circle App Kit supports the bridge/swap integrations, and Circle developer-controlled smart wallets hold the managed accounts. Privy supports email sign-in. The older Vite interface and older chain helpers remain in the repository but aren't the primary interface.

Email-only managed-wallet users authorize through their authenticated session and explicit confirmation. Accounts linked to an external wallet also sign transaction intents. User-held passkeys weren't introduced. This remains application-controlled custody.

## Features and how they work

1. Sign-in and managed wallets. Users sign in with supported email or wallet flows. Coretta restores or creates the associated managed smart wallet. Profile updates now distinguish browser permission problems, temporary database outages, and schema failures. Local accounts and history are separate from production data.

2. Damian. A deterministic parser extracts payment amounts, assets, recipients, and network direction. An optional server-side xAI model handles ordinary conversation using redacted recent history. That model has no transaction tools. Missing send/swap details can be completed in follow-up messages. Amount edits discard stale quotes. An unfinished swap can become a swap-and-send or swap-and-bridge preview. Cancellation clears the unfinished context. Questions, negation, conditional instructions, and quoted instructions don't directly produce executable payments.

3. Sending. USDC and EURC sends on Arc support resolved wallet addresses, emails, and saved recipients, with approval handling where required. Batch plans support up to 20 recipients. Unknown usernames aren't guessed. Saved names and Smart Arrival Pay IDs shouldn't be described as an unrestricted global username payment directory.

4. Swapping. USDC/EURC conversion on Arc uses live server quotes. The approved amount, token direction, expiry, and minimum received are bound to a signed quote. Outputs aren't invented before quoting. Compound send/bridge plans retain their individual stages and can finish only partly.

5. CCTP bridging. USDC can move between supported networks, including routes that don't involve Arc. The source stays distinct from the destination. A bridge defaults to the authenticated user's own managed wallet unless an external recipient is specified. Split plans exclude the funding chain from the destination count. The shared catalogue contains more networks than the managed wallet/provider can necessarily execute, so live route validation remains authoritative. Protocol fees and native gas are separate units.

6. Balances. Damian and the dashboard use verified account and chain reads. Chat displays familiar chain names and USDC amounts without chain IDs. Newly verified chains enter the verified total without counting Arc twice. Unavailable reads aren't treated as zero. EURC isn't silently added to USDC as though both had the same dollar value.

7. Coretta Guard. Settings separates payment access, spending limits, and approved destinations. The server checks freezes, per-payment token limits, separate USDC/EURC daily limits, payment counts, and recipient/network approvals. Reservations are locked per account to prevent concurrent requests exceeding limits. Increasing limits, unpausing, or approving destinations requires recent sign-in. Pending and uncertain payments keep reservations. These controls don't reverse submitted transactions or constitute complete real-time sanctions screening.

8. Smart Arrival. A recipient saves a Pay ID, receiving network, and token, then creates a 24-hour request link for an exact recipient amount. Changing the receive profile invalidates old open requests. The sender reviews verified destination funds. If preparation is needed, the interface drafts a swap or bridge into the sender's own wallet for Damian, without auto-submitting it. Preparation amounts remain the sender's choice and fees must be reviewed. After preparation, a separate final preview and confirmation sends exactly the requested amount. Extra prepared funds stay with the sender. Cancelling the final payment doesn't undo preparation. One sender can claim a request, and fulfillment requires a verified matching token transfer. USDC arrival uses supported managed-wallet networks. EURC arrival currently uses Arc. Final execution gas settings are bounded, but additional network charges and sponsorship aren't guaranteed.

9. Continuity and receipts. Payment operations, claims, and outcomes are saved server-side. Expired or uncertain submissions become UNKNOWN and aren't blindly repeated. Recorded Circle remittances and Smart Arrival submissions can be reconciled. Receipts show allowlisted payment details without signatures or secret provider payloads. Only never-submitted reservations can be cancelled. Recovery for every lost swap/bridge response and every compound stage remains incomplete.

10. Chat memory and usability. Chat stays mounted when navigating to other sections. Account/conversation checks prevent late responses replacing another conversation's state. Personalization, transaction-history access, and saved recipients have separate controls. Save-address prompts exclude the user's own wallet. Voice follows supported locale settings and stops when hidden. Payment controls have labeled fields, status messages, and mobile-sized controls. Complete translation and accessibility certification remain outstanding.

11. Gateway. The local interface reads confirmed and pending unified Gateway USDC balances separately from wallet balances. Depositing and spending remain disabled while enforceable sender-approved fee limits are unresolved. A displayed Gateway balance isn't automatically spendable through Coretta.

12. Security and diagnostics. Production startup rejects unsafe defaults and missing security configuration. Quote tampering, authorization replay, account ownership, concurrent reservations, uncertain outcomes, and payment-request races have regression coverage. Generated language suites include 46,080 send cases and 23,040 swap cases, alongside the existing bridge corpus. These are parser checks, not model training or a guarantee of perfect understanding.

## EURC and proposed Earn

Circle announced EURC CCTP support on 2 September 2026, starting with Ethereum and Base. Coretta's installed App Kit 1.13.0 bridge interface still accepts USDC only. This doesn't establish Arc EURC CCTP or EURC gas support, so those weren't enabled. Source: [Circle's EURC announcement](https://www.circle.com/blog/cctp-extends-circles-crosschain-trust-layer-to-eurc).

Coretta Earn powered by Aave is proposed, not implemented. A supply-and-withdraw-only interface would keep borrowing controls out of Coretta, but supplied assets still enter lending pools. Rates vary and withdrawals depend on available liquidity. Smart-contract, asset, governance, and fee risks remain. Sources: [Aave supplying](https://aave.com/help/supplying/supply-tokens), [Aave withdrawals](https://aave.com/help/supplying/withdraw-tokens).

Before implementing Earn, choose and verify the exact market, network, token, and protocol version. Use strict supply/withdraw-only server permissions, bounded approvals, live sourced rates, separate Earn and spendable balances, and confirmation for each action. Damian should explain verified facts and prepare previews without promising returns. Testnet rates must never be marketed as real earnings. Suggested warning: "Returns vary and aren't guaranteed. Your assets enter Aave lending pools and may lose value. Withdrawals depend on available liquidity, and network fees apply."

## What still needs validation

Live provider settlement, gas sponsorship, liquidity, and every route haven't been certified by mock tests. Full Gateway execution, all-provider recovery, feature migration/backfill, serverless recovery scheduling, and complete accessibility/localization remain outstanding. The user lifted the six-table RLS hold on 13 September, and that security migration was applied and checked. Earn wasn't added.

## Keeping this reference current

### Database security update, 13 September 2026

RLS is now enabled on BridgeBatch, BridgeOperation, SwapAndSendOperation, TransactionAuthorizationNonce, TransferApproval, and UserNotification in the configured Supabase database. Browser roles remain denied direct access. The configured backend connection retains read/write privileges and bypasses RLS, so server-side account checks remain essential. No records were removed or financial operations executed. The migration was rehearsed locally with rollback, and Supabase metadata and migration history were verified afterward. This doesn't certify live payment settlement or mean the rest of the app has been deployed.

### Local update, 13 September 2026: network sends and email lookup

Damian now understands a named send network before or after the recipient. USDC single-recipient sends use the nine managed-wallet test networks in the current registry: Arc, Arbitrum, Avalanche, Base, Ethereum, Monad, Optimism, Polygon, and Unichain. An explicit source and different destination still selects a bridge. Unsupported networks and mainnet instructions aren't silently changed to Arc. EURC sends remain on Arc.

The added non-Arc path uses a server-signed, expiring quote binding the network, asset, amount, receiving address, email association when supplied, source wallet, and execution gas limit. It checks balances and native gas, applies Guard, and requires sender confirmation. These are direct transfers, separate from the legacy Arc recipient-approval workflow. Settlement requires a matching on-chain transfer. Saved provider submissions can be reconciled without resubmitting an uncertain transfer.

Read-only email questions query verified Coretta email identities and active valid wallet records. Responses distinguish a ready wallet, a verified account with no wallet record, and an unresolved association. Database failures never establish wallet absence. Lookups don't create accounts or wallets. Email-based legacy sends also stop when a verified wallet is missing. Lookup endpoints require authentication and have bounded per-process account limits, which aren't a distributed production abuse-control system.

Current limits: non-Arc multi-recipient sends need separate previews. Existing Arc and bridge batch paths remain. The new send path doesn't promise gas sponsorship and needs sufficient native gas. Live provider settlement hasn't been exercised in these tests. The local database is isolated and does not establish registration status in production.

Validation: 27 existing API tests, 81 parser/profile/chat tests, and 13 local payment-control tests passed across the completed runs. The added generated same-network send suite covers more than 10,000 phrases. API and frontend type checks passed. A real browser read-only email lookup reached the local API and rendered its unresolved result without creating a wallet or payment. Earn remains proposed and unimplemented.

Update this overview after verified feature changes. Record the date, what users can do, how it works, tests performed, remaining limits, and whether it is local-only or deployed. Preserve the distinction between implemented, partially implemented, proposed, and independently verified.
