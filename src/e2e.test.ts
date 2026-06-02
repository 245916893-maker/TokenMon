import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import express from "express";
import { TokenDatabase } from "./storage/database";
import { ProxyServer, TokenRecordEvent } from "./proxy/server";

function tmpDbPath(): string {
  return path.join(os.tmpdir(), `tokenmon-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function httpRequest(options: http.RequestOptions, body?: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks).toString("utf-8") }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

describe("End-to-End: Proxy -> Database -> Dashboard API", () => {
  let db: TokenDatabase;
  let dbPath: string;
  let proxy: ProxyServer;
  let mockTarget: http.Server;
  let dashboardServer: http.Server;
  let proxyPort: number;
  let targetPort: number;
  let dashboardPort: number;

  before(async () => {
    dbPath = tmpDbPath();
    db = new TokenDatabase(dbPath);

    mockTarget = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf-8");
        let parsed: Record<string, unknown> = {};
        try { parsed = JSON.parse(body); } catch {}

        if (parsed.stream === true) {
          res.writeHead(200, { "content-type": "text/event-stream" });
          res.write(`data: ${JSON.stringify({ model: parsed.model, choices: [{ delta: { content: "Hi" } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ model: parsed.model, usage: { prompt_tokens: 50, completion_tokens: 30, total_tokens: 80 } })}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
        } else {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({
            id: "test",
            model: parsed.model || "gpt-4o",
            usage: { prompt_tokens: 200, completion_tokens: 100, total_tokens: 300 },
          }));
        }
      });
    });

    await new Promise<void>((resolve) => {
      mockTarget.listen(0, () => {
        const addr = mockTarget.address();
        targetPort = typeof addr === "object" && addr ? addr.port : 0;
        resolve();
      });
    });

    proxyPort = targetPort + 1;
    proxy = new ProxyServer({
      port: proxyPort,
      targetBaseUrl: `http://127.0.0.1:${targetPort}/v1`,
      dailyTokenLimit: 0,
      db,
    });
    await proxy.start();

    const app = express();
    app.get("/api/stats/today", (_req, res) => {
      const today = todayStr();
      res.json(db.getDailyStats(today));
    });
    app.get("/api/stats/by-model", (req, res) => {
      const today = todayStr();
      res.json(db.getStatsByModel(today, today));
    });
    app.get("/api/stats/by-source", (req, res) => {
      const today = todayStr();
      res.json(db.getStatsBySource(today, today));
    });
    app.get("/api/records/recent", (req, res) => {
      const limit = parseInt(req.query.limit as string) || 50;
      res.json(db.getRecentRecords(limit));
    });
    app.get("/api/cost", (req, res) => {
      const today = todayStr();
      const pricing = { "gpt-4o": { input_price: 0.005, output_price: 0.015 } };
      res.json(db.getCostEstimate(today, today, pricing));
    });

    dashboardServer = http.createServer(app);
    await new Promise<void>((resolve) => {
      dashboardServer.listen(0, () => {
        const addr = dashboardServer.address();
        dashboardPort = typeof addr === "object" && addr ? addr.port : 0;
        resolve();
      });
    });
  });

  after(async () => {
    await proxy.stop();
    await new Promise<void>((resolve) => mockTarget.close(() => resolve()));
    await new Promise<void>((resolve) => dashboardServer.close(() => resolve()));
    db.close();
    try { fs.unlinkSync(dbPath); } catch {}
  });

  it("Step 1: send non-streaming request through proxy", async () => {
    const body = JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "Hello" }] });
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: proxyPort,
      path: "/v1/chat/completions",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        "x-tokenmon-source": "e2e-test",
      },
    }, body);

    assert.equal(res.status, 200);
    const json = JSON.parse(res.body);
    assert.equal(json.usage.total_tokens, 300);
  });

  it("Step 2: send streaming request through proxy", async () => {
    const body = JSON.stringify({ model: "gpt-4o", messages: [{ role: "user", content: "Stream" }], stream: true });
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: proxyPort,
      path: "/v1/chat/completions",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        "x-tokenmon-source": "e2e-stream",
      },
    }, body);

    assert.equal(res.status, 200);
    assert.ok(res.body.includes("[DONE]"));
  });

  it("Step 3: send another request with different source", async () => {
    const body = JSON.stringify({ model: "gpt-4o-mini", messages: [{ role: "user", content: "Another" }] });
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: proxyPort,
      path: "/v1/chat/completions",
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
        "x-tokenmon-source": "e2e-another",
      },
    }, body);

    assert.equal(res.status, 200);
  });

  it("Step 4: wait for all records to be persisted", async () => {
    await new Promise(r => setTimeout(r, 300));
    const records = db.getRecentRecords(10);
    assert.ok(records.length >= 3, `Expected at least 3 records, got ${records.length}`);
  });

  it("Step 5: verify dashboard API /api/stats/today", async () => {
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: dashboardPort,
      path: "/api/stats/today",
      method: "GET",
    });

    assert.equal(res.status, 200);
    const stats = JSON.parse(res.body);
    assert.ok(stats.total_tokens > 0, "Total tokens should be > 0");
    assert.ok(stats.request_count >= 3, `Expected >= 3 requests, got ${stats.request_count}`);
  });

  it("Step 6: verify dashboard API /api/stats/by-model", async () => {
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: dashboardPort,
      path: "/api/stats/by-model",
      method: "GET",
    });

    assert.equal(res.status, 200);
    const models = JSON.parse(res.body);
    assert.ok(Array.isArray(models));
    assert.ok(models.length >= 1);
    const gpt4o = models.find((m: any) => m.model === "gpt-4o");
    assert.ok(gpt4o, "Should have gpt-4o model stats");
    assert.ok(gpt4o.total_tokens > 0);
  });

  it("Step 7: verify dashboard API /api/stats/by-source", async () => {
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: dashboardPort,
      path: "/api/stats/by-source",
      method: "GET",
    });

    assert.equal(res.status, 200);
    const sources = JSON.parse(res.body);
    assert.ok(Array.isArray(sources));
    const e2eTest = sources.find((s: any) => s.source === "e2e-test");
    assert.ok(e2eTest, "Should have e2e-test source");
    assert.equal(e2eTest.total_tokens, 300);
  });

  it("Step 8: verify dashboard API /api/records/recent", async () => {
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: dashboardPort,
      path: "/api/records/recent?limit=5",
      method: "GET",
    });

    assert.equal(res.status, 200);
    const records = JSON.parse(res.body);
    assert.ok(Array.isArray(records));
    assert.ok(records.length >= 3);
    assert.ok(records[0].id > records[1].id, "Records should be in descending order");
  });

  it("Step 9: verify dashboard API /api/cost", async () => {
    const res = await httpRequest({
      hostname: "127.0.0.1",
      port: dashboardPort,
      path: "/api/cost",
      method: "GET",
    });

    assert.equal(res.status, 200);
    const cost = JSON.parse(res.body);
    assert.ok("total_cost" in cost);
    assert.ok("by_model" in cost);
    assert.ok(cost.total_cost > 0, "Cost should be > 0 for gpt-4o requests");
  });

  it("Step 10: verify database consistency", async () => {
    const today = todayStr();
    const stats = db.getDailyStats(today);
    const modelStats = db.getStatsByModel(today, today);
    const sourceStats = db.getStatsBySource(today, today);

    const modelTotal = modelStats.reduce((sum, m) => sum + m.total_tokens, 0);
    assert.equal(modelTotal, stats.total_tokens, "Model stats total should match daily total");

    const sourceTotal = sourceStats.reduce((sum, s) => sum + s.total_tokens, 0);
    assert.equal(sourceTotal, stats.total_tokens, "Source stats total should match daily total");

    const modelReqCount = modelStats.reduce((sum, m) => sum + m.request_count, 0);
    assert.equal(modelReqCount, stats.request_count, "Model request count should match daily count");
  });
});
