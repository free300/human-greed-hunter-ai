# Human Greed Hunter AI

Multi-chain meme-token scanner with a server-side autonomous **paper-trading-only** engine.

## Included
- DexScreener discovery for Solana, Ethereum, Base and BNB Chain.
- RugCheck and GoPlus lookups where available. Unknown or flagged results are blocked from paper entries.
- $50 simulated wallet, $5 per position, maximum 3 concurrent positions.
- Simulated stop loss 12%, take profit 25%, daily realized-loss circuit breaker $5.
- Cloudflare Cron Trigger runs the engine once per minute while START is enabled.
- D1 stores engine state, paper positions and trade history. The dashboard can close; the server continues.
- START performs an immediate server scan, then scheduled scans continue automatically. STOP disables the server engine.

## One-time Cloudflare setup
1. In Cloudflare Dashboard, open **Workers & Pages → D1 SQL Database → Create database**.
2. Name it exactly `human-greed-hunter-db`.
3. Copy its **Database ID** and replace `REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID` in `wrangler.toml`.
4. In the GitHub-connected Worker build settings, use deploy command:
   `npx wrangler d1 migrations apply human-greed-hunter-db --remote && npx wrangler deploy`
5. Save and deploy. The migration in `migrations/0001_initial.sql` creates the required tables.

The Database ID is an identifier, not a password. Never share Cloudflare API tokens, wallet private keys or seed phrases.

## Runtime
- Press START once. The Worker performs an immediate cycle and the Cron Trigger continues once per minute.
- Keep the dashboard open only to view live status; it is not required for server-side execution.
- STOP disables future cycles. A cycle already in progress may finish.
- If a data provider is unavailable, the engine records the error and tries again on the next scheduled cycle.
- The dashboard refreshes server state periodically; SCAN NOW is only a manual diagnostic scan.

## Important limitations
This project does not submit blockchain transactions, connect a wallet, or trade real funds. The score is a deterministic heuristic, not a trained AI model or a pump prediction. A clean third-party security result is not a guarantee that a token is safe. Cron execution is once per minute, not every 30 seconds. Paper fills use observed market prices and do not model real slippage, fees or execution latency.

## Run locally
Requires Node.js 20+.

    npm install
    npm run dev

## API
- GET /api/health
- GET /api/scan
- GET /api/engine
- POST /api/engine with `{"action":"start"}`, `{"action":"stop"}`, or `{"action":"reset"}`
