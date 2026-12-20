# Qinano QMS Status API

Paid x402 API: live QMS Testnet 2 status (latest block, gas price, chain ID)
read from the public RPC. Price: 0.005 USDC per call on Base, paid directly
to the provider wallet. No API key.

- `POST /qms/status` — paid endpoint (x402 v2, exact scheme)
- `GET /openapi.json` — OpenAPI with `x-payment-info`
- `GET /.well-known/x402` — discovery document

Run: `node server.mjs` (Node >= 18, no dependencies).
Env: `PORT`, `PAY_TO` (payout wallet), `PUBLIC_ORIGIN` (public HTTPS origin).
