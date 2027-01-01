import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

function fakeDb() {
  const seen = new Set();
  return {
    seen,
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async run() { return { meta: { changes: 1 } }; },
        async first() { return { events: seen.size, fee_payers: seen.size, latest_block_time: null, latest_received_at: null }; },
        _sql: sql, _args: () => args
      };
    },
    async batch(stmts) {
      return stmts.map(s => {
        const signature = s._args()[0];
        const fresh = !seen.has(signature);
        seen.add(signature);
        return { meta: { changes: fresh ? 1 : 0 } };
      });
    }
  };
}

test("Helius ingestion rejects missing and invalid authentication", async () => {
  const env = { DB: fakeDb(), HELIUS_WEBHOOK_SECRET: "test-secret" };
  const noAuth = await worker.fetch(new Request("https://unit.test/api/onchain/helius", { method: "POST", body: "[]" }), env, {});
  assert.equal(noAuth.status, 401);
  const badAuth = await worker.fetch(new Request("https://unit.test/api/onchain/helius", { method: "POST", headers: { authorization: "wrong" }, body: "[]" }), env, {});
  assert.equal(badAuth.status, 401);
});

test("Helius ingestion stores only signed events and deduplicates signatures", async () => {
  const env = { DB: fakeDb(), HELIUS_WEBHOOK_SECRET: "test-secret" };
  const tx = { signature: "sig-123", timestamp: 1800000000, type: "SWAP", feePayer: "wallet-1", tokenTransfers: [{ mint: "mint-1", tokenAmount: 12 }] };
  const request = () => new Request("https://unit.test/api/onchain/helius", {
    method: "POST", headers: { authorization: "test-secret", "content-type": "application/json" }, body: JSON.stringify([tx, tx, { type: "NO_SIGNATURE" }])
  });
  const response = await worker.fetch(request(), env, {});
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(data.accepted, 2);
  assert.equal(data.inserted, 1);
  assert.equal(data.duplicates, 1);
  const second = await worker.fetch(request(), env, {});
  assert.equal((await second.json()).inserted, 0);
});

test("Helius ingestion rejects oversized payloads", async () => {
  const env = { DB: fakeDb(), HELIUS_WEBHOOK_SECRET: "test-secret" };
  const response = await worker.fetch(new Request("https://unit.test/api/onchain/helius", {
    method: "POST", headers: { authorization: "test-secret" }, body: "x".repeat(1_000_001)
  }), env, {});
  assert.equal(response.status, 413);
});
