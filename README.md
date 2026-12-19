# Coretta

Coretta is an Arc Testnet remittance application for sending and swapping supported stablecoins through a conversational assistant. The product combines Privy authentication, Circle developer-controlled wallets, Prisma and Supabase PostgreSQL, transaction previews, mandatory approval, activity history, and an optional server-side xAI conversation model.

## Coretta Markets

Built as a separate feature on 14 December 2026 for the Long Tail AI Agents track. Open [the local dashboard](http://localhost:3000/intelligence) without signing in, or ask Damian “Compare Solana fees” in Coretta. This read-only feature does not send funds or require a Solana wallet.

Use Node 22 or later. Run `npm ci`, `npm ci --prefix apps/landing --legacy-peer-deps`, then `npm run db:generate`. For the full app, configure local PostgreSQL as described below and run the API and landing app. For the standalone market demo, use `npm run demo:market` and in a second terminal run `npm run dev:landing` with `NEXT_PUBLIC_API_URL=http://localhost:3001`. No database or payment credentials are needed for this demo.

The full API and the demo both default to port 3001. Run only one, or set `MARKET_DEMO_PORT` and point the frontend at that port. The demo only serves the public market endpoint. Signing in and using Damian in chat require the full API.

### How CoinGecko API is used

[CoinGecko Simple Price](https://docs.coingecko.com/reference/simple-price) supplies SOL, USDC and USDT prices, 24-hour changes and observation times. The dollar value, peg deviation, fee conversions and watch rules depend on these prices. Set either `COINGECKO_DEMO_API_KEY` or `COINGECKO_PRO_API_KEY` on the API server for higher limits. The public price feed can be rate limited. CoinGecko Onchain and its public GeckoTerminal fallback supply pools ordered by 24-hour volume. Coretta checks both mint addresses, drops duplicates and displays up to four SOL/USDC or USDT/USDC pools with the largest reported reserves among those returned. Pool names alone cannot establish token identity.

### How Solana is used

The service checks the mainnet genesis hash, fetches a recent blockhash and calls [getFeeForMessage](https://solana.com/docs/rpc/http/getfeeformessage) on an unsigned one-signature example. It queries rent exemption for a standard 165-byte token account. Estimates omit priority fees, slippage and cash-out charges. No transaction is signed or broadcast.

### Test the market monitor

- Enter 100 tokens and compare recipient values and new versus existing token accounts. Set the fee ceiling above the displayed fee and start watching to see an in-page alert. Feeds refresh about every 65 seconds while open. Stale prices expire after five minutes, network fees after two. Missing inputs pause affected alerts. The dashboard links to the underlying pools and data sources.
- Run `npm run test:intelligence` for deterministic tests with synthetic inputs. The app itself only displays live provider results.

### Local demo screenshots

These captures show live observations at the displayed times. Open the dashboard for current values.

![Prices, recipient value and Solana account costs](docs/remittance-intelligence/overview.png)

![A fee alert and mint-checked liquidity pools](docs/remittance-intelligence/watch.png)

<img src="docs/remittance-intelligence/mobile.png" width="320" alt="Mobile view of the Solana remittance monitor" />

## Ask Damian in Earn

Open Earn in the app and type a question or choose a prompt. Damian can explain the test token, risks, approvals and withdrawals without signing in. With an active wallet, he reads the Earn endpoint for balances, allowance, variable APY, network gas balance and receipt status. The embedded conversation is temporary and separate from Chat. Questions never submit a transaction. Use the existing Earn controls to review and confirm each action.

## Applications

| Path | Purpose |
|------|---------|
| `apps/landing` | Primary Next.js landing site and Coretta application |
| `apps/api` | Fastify API for authentication, wallets, transfers, swaps, chat, and activity |
| `apps/web` | Legacy Vite interface retained for compatibility |
| `packages/db` | Prisma schema and migrations for Supabase PostgreSQL |
| `packages/chain` | Arc clients, bundler integration, and transaction helpers |
| `packages/shared` | Shared chain constants, validation, and policy types |

## User flow

1. The public landing page opens at `/`.
2. `/app` checks the local onboarding version and redirects new users to `/app/onboarding`.
3. Users authenticate with Privy email OTP or an EVM wallet ownership signature.
4. Coretta restores or provisions the linked Circle developer-controlled smart wallet.
5. The dashboard shows combined balances, token details, and activity.
6. Chat prepares a locked transaction preview. Funds cannot move until the user confirms and signs.
7. Pending, settled, and failed activity entries expose their full transaction details.

The application includes Dashboard, Chat, Usage, and Settings sections. Chat memory, transaction-history access, and saved-recipient lookup have independent user controls.

## Requirements

- Node.js 20 or newer
- npm
- A Supabase PostgreSQL project
- Privy application credentials
- Circle developer-controlled wallet credentials
- An Arc Testnet RPC URL and bundler URL
- A WalletConnect project ID for external-wallet support
- An optional xAI API key for natural Damian responses

## Local setup

Install the root packages and the separate landing application dependencies:

```bash
npm install
npm install --prefix apps/landing --legacy-peer-deps
```

Copy the example environment files without committing the resulting files:

```bash
cp .env.example .env
cp apps/landing/.env.example apps/landing/.env.local
```

Generate Prisma and apply committed migrations:

```bash
npm run db:generate
npx prisma migrate deploy --schema packages/db/prisma/schema.prisma
```

Start the API and primary application:

```bash
npm run dev
```

Local endpoints:

- Landing: `http://localhost:3000`
- Onboarding: `http://localhost:3000/app/onboarding`
- Application: `http://localhost:3000/app`
- API: `http://localhost:3001`
- API health: `http://localhost:3001/health`
- Database health: `http://localhost:3001/health/database`

## Configuration

Start from `.env.example`, `apps/api/.env.example`, and `apps/landing/.env.example`. Real values belong only in local ignored files or deployment-provider secret storage.

API variables:

| Variable | Purpose |
|----------|---------|
| `DATABASE_URL` | Supabase pooler connection used by the runtime |
| `DIRECT_URL` | Direct or session-pooler connection used for migrations |
| `SESSION_SECRET` | Coretta session signing secret |
| `WALLET_ENCRYPTION_KEY` | Encryption key for managed-wallet material |
| `CORS_ORIGIN` | Allowed landing and application origins |
| `ARC_TESTNET_RPC_URL` | Arc Testnet JSON-RPC endpoint |
| `BUNDLER_RPC_URL` | ERC-4337 bundler endpoint |
| `CIRCLE_API_KEY` | Circle server credential |
| `CIRCLE_ENTITY_SECRET` | Circle entity secret |
| `CIRCLE_WALLET_SET_ID` | Circle wallet-set identifier |
| `PRIVY_APP_ID` | Privy application identifier |
| `PRIVY_APP_SECRET` | Privy server secret |
| `PRIVY_JWT_VERIFICATION_KEY` | Optional local JWT verification key |
| `XAI_API_KEY` | Optional server-only xAI credential |
| `XAI_MODEL` | Optional xAI model name, defaults to `grok-4.3` |

Landing variables:

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_API_URL` | Public URL of the deployed Coretta API |
| `NEXT_PUBLIC_APP_URL` | Public application URL |
| `NEXT_PUBLIC_WC_PROJECT_ID` | WalletConnect project identifier |
| `NEXT_PUBLIC_PRIVY_APP_ID` | Browser-safe Privy application identifier |

Never add `NEXT_PUBLIC_` to a server secret.

### Damian encryption-key compatibility

Existing encrypted Damian messages were written with `SESSION_SECRET` as the fallback key. Leave `AI_MEMORY_KEY` unset until a dual-key reader and one-time data migration are deployed. The rotation must also preserve or migrate the actor hashes currently derived from the same key. Setting a new value without that migration can make existing conversations unreadable or unreachable.

## Verification

Run the same checks expected before deployment:

```bash
npm run lint
npm test
npm run build
```

The tests cover transaction authorization, intent preservation, wallet ownership parsing, saved-recipient validation, provider redaction, memory summaries, Arc asset selection, and prompt-injection handling.

## Database deployment

Prisma migrations are stored in `packages/db/prisma/migrations`. Check the linked Supabase database before deployment:

```bash
npx prisma migrate status --schema packages/db/prisma/schema.prisma
```

Apply only committed pending migrations:

```bash
npx prisma migrate deploy --schema packages/db/prisma/schema.prisma
```

All Coretta tables in Supabase's exposed `public` schema have RLS enabled. The
`anon` and `authenticated` database roles have no table access because Coretta
uses Prisma from the API server instead of querying Supabase from the browser.
HTTP database work switches to the non-login, non-bypass `coretta_request`
role inside each transaction. A verified server session supplies its user context.
The six payment-tracking tables enforce owner/participant policies, including
queries through relations and raw SQL. Missing context denies access to those
tables. Startup checks that this isolation is active. Other tables retain
server-side authorization, and explicitly scoped recovery jobs remain privileged.
Any future browser-facing table must receive explicit grants, matching RLS
policies, and access tests in the same migration.

Do not use `prisma db push` against production.

## Vercel deployment

Coretta uses two Vercel projects:

| Project | Root directory | Role |
|---------|----------------|------|
| `coretta-testnet-api` | `apps/api` | Fastify API |
| `coretta-landing-page-test` | `apps/landing` | Landing and application |

Deploy the API first, verify `/health` and `/health/database`, then deploy the landing project. Environment-variable changes apply only to new deployments.

The xAI key must be stored as a Sensitive variable named exactly `XAI_API_KEY` in the API project. Configure it separately for Preview and Production. Keep `XAI_MODEL` in those same scopes.

See `docs/VERCEL_DEPLOYMENT.md` and `docs/PRODUCTION_READINESS.md` for the full checklist.

## Repository security

- `.env*`, `.vercel`, Supabase temporary linkage data, database files, private keys, recovery exports, and entity-secret backups are ignored.
- Commit only example environment files containing placeholders.
- Keep Circle, Privy, xAI, database, bundler, and encryption values in local ignored files or Vercel Sensitive variables.
- Rotate any credential that is exposed in a terminal transcript, screenshot, chat, commit, or build log.

## References

- [Arc Testnet](https://docs.arc.io/arc/references/connect-to-arc)
- [Circle developer-controlled wallets](https://developers.circle.com/wallets/dev-controlled)
- [Circle Paymaster](https://developers.circle.com/paymaster/pay-gas-fees-usdc)
- [Privy React authentication](https://docs.privy.io/basics/react/setup)
- [Prisma migrations](https://www.prisma.io/docs/orm/prisma-migrate/workflows/development-and-production)
- [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
