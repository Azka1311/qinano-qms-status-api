const PAY_TO = "0xBCE7C6F84D595F85CCF1D4278FC9CF7DCBCBD450";
const FACILITATOR = "https://x402.org/facilitator";
const QMS_RPC = "https://rpc.testnet.qms.finance";

function offer(origin) {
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
  // The public QMS RPC occasionally returns an empty body (seen 17 and
  // 21 Dec 2026); retry a few times before giving up.
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(QMS_RPC, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const text = await r.text();
      if (!text) throw new Error("empty response body");
      const j = JSON.parse(text);
      if (j.error) throw new Error(j.error.message || "RPC error");
      return j.result;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
    }
  }
  throw lastErr;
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

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, PAYMENT-SIGNATURE",
      "access-control-expose-headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
      ...extra,
    },
  });
}

export default {
  async fetch(req) {
    const url = new URL(req.url);
    const origin = url.origin;
    if (req.method === "OPTIONS") return json(204, {});
    if (url.pathname === "/") return json(200, { service: "Qinano QMS Status API", paidEndpoint: "POST /qms/status", price: "0.005 USDC on Base" });
    if (url.pathname === "/.well-known/x402") return json(200, { version: 2, resources: [offer(origin).resource] });
    if (url.pathname === "/openapi.json") {
      const o = offer(origin);
      return json(200, {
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
      const o = offer(origin);
      const encoded = req.headers.get("PAYMENT-SIGNATURE");
      if (!encoded) return json(402, o, { "PAYMENT-REQUIRED": btoa(JSON.stringify(o)) });
      let payment;
      try { payment = JSON.parse(atob(encoded)); }
      catch { return json(400, { error: "Invalid payment" }); }
      const body = JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements: o.accepts[0] });
      const headers = { "content-type": "application/json" };
      const verify = await (await fetch(`${FACILITATOR}/verify`, { method: "POST", headers, body })).json().catch(() => null);
      if (!verify?.isValid) return json(402, { error: "Payment verification failed" });
      // Fetch the data BEFORE settling, so a buyer is never charged
      // when the QMS RPC is down.
      let data;
      try { data = await qmsStatus(); }
      catch (e) { return json(502, { error: `QMS RPC unavailable, payment not settled: ${e.message}` }); }
      const settleRes = await fetch(`${FACILITATOR}/settle`, { method: "POST", headers, body });
      const settlement = await settleRes.json().catch(() => null);
      if (!settleRes.ok || !settlement?.success) return json(502, { error: "Payment settlement failed" });
      return json(200, data, { "PAYMENT-RESPONSE": btoa(JSON.stringify(settlement)) });
    }
    return json(404, { error: "Not found" });
  },
};
