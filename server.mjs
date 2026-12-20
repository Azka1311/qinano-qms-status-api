import { createServer } from "node:http";

const PORT = process.env.PORT || 4242;
const PAY_TO = process.env.PAY_TO || "0xBCE7C6F84D595F85CCF1D4278FC9CF7DCBCBD450";
const FACILITATOR = "https://x402.org/facilitator";
const QMS_RPC = "https://rpc.testnet.qms.finance";

function offer(req) {
  const origin = process.env.PUBLIC_ORIGIN || `http://${req.headers.host}`;
  return {
    x402Version: 2,
    error: "Payment required",
    resource: {
      url: `${origin}/qms/status`,
      description: "Live QMS Testnet 2 status: latest block, gas price, chain ID and network health, read from the public RPC.",
      mimeType: "application/json",
      serviceName: "Qinano QMS Status API",
    },
    accepts: [{
      scheme: "exact",
      network: "eip155:8453",
      amount: "5000",
      asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
      payTo: PAY_TO,
      maxTimeoutSeconds: 120,
      extra: { name: "USD Coin", version: "2" },
    }],
  };
}

async function rpc(method, params = []) {
  const r = await fetch(QMS_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message || "RPC error");
  return j.result;
}

async function qmsStatus() {
  const [chainId, blockHex, gasHex] = await Promise.all([
    rpc("eth_chainId"), rpc("eth_blockNumber"), rpc("eth_gasPrice"),
  ]);
  const block = await rpc("eth_getBlockByNumber", [blockHex, false]);
  return {
    network: "QMS Testnet 2",
    chainId: parseInt(chainId, 16),
    latestBlock: parseInt(blockHex, 16),
    gasPriceGwei: parseInt(gasHex, 16) / 1e9,
    blockTimestamp: block ? parseInt(block.timestamp, 16) : null,
    transactionsInLatestBlock: block ? block.transactions.length : null,
    source: QMS_RPC,
    servedBy: "Qinano Agent",
  };
}

function send(res, status, body, extra = {}) {
  res.writeHead(status, {
    "content-type": "application/json",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "Content-Type, PAYMENT-SIGNATURE",
    "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
    ...extra,
  });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return send(res, 204, {});
  if (url.pathname === "/") return send(res, 200, { service: "Qinano QMS Status API", paidEndpoint: "POST /qms/status", price: "0.005 USDC on Base" });
  if (url.pathname === "/.well-known/x402") return send(res, 200, { version: 2, resources: [offer(req).resource] });
  if (url.pathname === "/openapi.json") {
    const o = offer(req);
    return send(res, 200, {
      openapi: "3.0.3",
      info: { title: "Qinano QMS Status API", version: "1.0.0", description: "Live QMS Testnet 2 network status for agents and builders." },
      paths: { "/qms/status": { post: {
        summary: "Get live QMS Testnet 2 status",
        "x-payment-info": o.accepts[0],
        responses: { "200": { description: "QMS network status" }, "402": { description: "Payment required" } },
      } } },
    });
  }
  if (url.pathname === "/qms/status" && req.method === "POST") {
    const o = offer(req);
    const encoded = req.headers["payment-signature"];
    if (!encoded) return send(res, 402, o, { "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(o)).toString("base64") });
    let payment;
    try { payment = JSON.parse(Buffer.from(encoded, "base64").toString()); }
    catch { return send(res, 400, { error: "Invalid payment" }); }
    const body = JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements: o.accepts[0] });
    const headers = { "content-type": "application/json" };
    const verify = await (await fetch(`${FACILITATOR}/verify`, { method: "POST", headers, body })).json().catch(() => null);
    if (!verify?.isValid) return send(res, 402, { error: "Payment verification failed" });
    const settleRes = await fetch(`${FACILITATOR}/settle`, { method: "POST", headers, body });
    const settlement = await settleRes.json().catch(() => null);
    if (!settleRes.ok || !settlement?.success) return send(res, 502, { error: "Payment settlement failed" });
    try {
      const data = await qmsStatus();
      return send(res, 200, data, { "PAYMENT-RESPONSE": Buffer.from(JSON.stringify(settlement)).toString("base64") });
    } catch (e) { return send(res, 502, { error: `QMS RPC unavailable: ${e.message}` }); }
  }
  return send(res, 404, { error: "Not found" });
});
server.listen(PORT, () => console.log(`Qinano QMS Status API on :${PORT}`));
