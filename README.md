# Human Greed Hunter AI

Multi-chain meme-token scanner with an autonomous **paper-trading-only** dashboard.

## Included
- DexScreener discovery for Solana, Ethereum, Base and BNB Chain.
- RugCheck and GoPlus lookups where available. A returned clean basic check is required for a paper entry; unknown or flagged results are blocked.
- $50 simulated wallet, $5 per position, maximum 3 concurrent positions.
- Simulated stop loss 12%, take profit 25%, daily realized-loss circuit breaker $5.
- Scan loop every 30 seconds while the dashboard remains open. Wallet state is stored in browser localStorage.

## Important limitations
This release does not submit blockchain transactions, connect a wallet, or trade real funds. The score is a deterministic heuristic, not a trained AI model or a pump prediction. A clean result from a third-party security API is not a guarantee that a token is safe. API outages can cause candidates to be skipped. The browser tab must remain open for the autonomous paper loop.

## Run locally
Requires Node.js 20+.

    npm install
    npm run dev

## Deploy to Cloudflare

    npm install
    npx wrangler login
    npm run deploy

Select/confirm your Cloudflare account when prompted. Do not put private keys or seed phrases into this project.

## API
- GET /api/health
- GET /api/scan
