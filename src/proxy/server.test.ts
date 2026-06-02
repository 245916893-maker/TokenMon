import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "http";
import fs from "fs";
import path from "path";
import os from "os";
import { TokenDatabase } from "../storage/database";
import { ProxyServer, TokenRecordEvent } from "./server";

function tmpDbPath(): string {
  return path.join(os.tmpdir(), `tokenmon-proxy-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
}

function httpRequest(options: http.RequestOptions, body?: string): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("end", () => {
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString("utf-8"),
        });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function httpStreamRequest(options: http.RequestOptions, body?: string): Promise<{ status: number; chunks: string[] }> {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      const chunks: string[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk.toString("utf-8")));
      res.on("end", () => resolve({ status: res.statusCode || 0, chunks }));
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function getServerPort(server: http.Server): number {
  const addr = server.address();
  return typeof addr === "object" && addr ? addr.port : 0;
}

describe("ProxyServer", () => {
  let db: TokenDatabase;
  let dbPath: string;
  let proxy: ProxyServer;
  let mockTarget: http.Server;
  let proxyPort: number;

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

        if (req.url === "/v1/chat/completions" && parsed.stream === true) {
          res.writeHead(200, {
            "content-type": "text/event-stream",
            "cache-control": "no-cache",
          });
          res.write(`data: ${JSON.stringify({ id: "1", model: parsed.model || "gpt-4o", choices: [{ delta: { content: "Hello" } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ id: "1", model: parsed.model || "gpt-4o", choices: [{ delta: { content: " world" } }] })}\n\n`);
          res.write(`data: ${JSON.stringify({ id: "1", model: parsed.model || "gpt-4o", usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } })}\n\n`);
          res.write("data: [DONE]\n\n");
          res.end();
        } else if (req.url === "/v1/chat/completions") {
          const responseBody = {
            id: "chatcmpl-test",
            model: parsed.model || "gpt-4o",
            choices: [{ message: { role: "assistant", content: "Hello!" } }],
            usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
          };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(responseBody));
        } else if (req.url === "/v1/no-usage") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ result: "no usage field" }));
        } else if (req.url === "/v1/error") {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "internal error" }));
        } else {
          res.writeHead(404);
          res.end("Not Found");
        }
      });
    });

    await new Promise<void>((resolve) => {
      mockTarget.listen(0, () => resolve());
    });
    const targetPort = getServerPort(mockTarget);

    proxy = new ProxyServer({
      port: 0,
      targetBaseUrl: `http://127.0.0.1:${targetPort}/v1`,
      dailyTokenLimit: 0,
      db,
    });
    await proxy.start();
    proxyPort = proxy.getActualPort();
  });

  after(async () => {
    await proxy.stop();
    await new Promise<void>((resolve) => mockTarget.close(() => resolve()));
    db.close();
    try { fs.unlinkSync(dbPath); } catch {}
  });

  describe("Non-streaming requests", () => {
    it("should forward request and capture token usage", async () => {
      const events: TokenRecordEvent[] = [];
      proxy.once("token-recorded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "Hello" }],
      });

      const res = await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      assert.equal(res.status, 200);
      const json = JSON.parse(res.body);
      assert.equal(json.usage.total_tokens, 150);

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].record.model, "gpt-4o");
      assert.equal(events[0].record.prompt_tokens, 100);
      assert.equal(events[0].record.completion_tokens, 50);
      assert.equal(events[0].record.total_tokens, 150);
    });

    it("should not record when response has no usage field", async () => {
      let recorded = false;
      proxy.once("token-recorded", () => { recorded = true; });

      const requestBody = JSON.stringify({ model: "gpt-4o" });
      const res = await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/no-usage",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      assert.equal(res.status, 200);
      await new Promise(r => setTimeout(r, 100));
      assert.equal(recorded, false);
    });

    it("should not record when target returns error status", async () => {
      let recorded = false;
      proxy.once("token-recorded", () => { recorded = true; });

      const requestBody = JSON.stringify({ model: "gpt-4o" });
      const res = await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/error",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      assert.equal(res.status, 500);
      await new Promise(r => setTimeout(r, 100));
      assert.equal(recorded, false);
    });
  });

  describe("Streaming (SSE) requests", () => {
    it("should forward stream and capture token usage from last chunk", async () => {
      const events: TokenRecordEvent[] = [];
      proxy.once("token-recorded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "Hello" }],
        stream: true,
      });

      const res = await httpStreamRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      assert.equal(res.status, 200);
      assert.ok(res.chunks.length > 0);

      const allData = res.chunks.join("");
      assert.ok(allData.includes("data:"));
      assert.ok(allData.includes("[DONE]"));

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].record.prompt_tokens, 10);
      assert.equal(events[0].record.completion_tokens, 20);
      assert.equal(events[0].record.total_tokens, 30);
    });
  });

  describe("Source identification", () => {
    it("should extract source from X-TokenMon-Source header", async () => {
      const events: TokenRecordEvent[] = [];
      proxy.once("token-recorded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "test" }],
      });

      await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
          "x-tokenmon-source": "my-cursor",
        },
      }, requestBody);

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].record.source, "my-cursor");
    });

    it("should extract source from _source query parameter", async () => {
      const events: TokenRecordEvent[] = [];
      proxy.once("token-recorded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "test" }],
      });

      await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions?_source=my-trae",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].record.source, "my-trae");
    });

    it("should prefer header source over query source", async () => {
      const events: TokenRecordEvent[] = [];
      proxy.once("token-recorded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "test" }],
      });

      await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions?_source=query-source",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
          "x-tokenmon-source": "header-source",
        },
      }, requestBody);

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].record.source, "header-source");
    });

    it("should default to 'unknown' when no source provided", async () => {
      const events: TokenRecordEvent[] = [];
      proxy.once("token-recorded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "test" }],
      });

      await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].record.source, "unknown");
    });
  });

  describe("Threshold detection", () => {
    it("should emit threshold-exceeded when daily limit is exceeded", async () => {
      proxy.updateOptions({ dailyTokenLimit: 1 });

      const events: TokenRecordEvent[] = [];
      proxy.once("threshold-exceeded", (e: TokenRecordEvent) => events.push(e));

      const requestBody = JSON.stringify({
        model: "gpt-4o",
        messages: [{ role: "user", content: "test" }],
      });

      await httpRequest({
        hostname: "127.0.0.1",
        port: proxyPort,
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      await new Promise(r => setTimeout(r, 100));
      assert.equal(events.length, 1);
      assert.equal(events[0].thresholdExceeded, true);
      assert.ok(events[0].dailyTotal >= 1);

      proxy.updateOptions({ dailyTokenLimit: 0 });
    });
  });

  describe("Error handling", () => {
    it("should return 502 when target is unreachable", async () => {
      const dp = new ProxyServer({
        port: 0,
        targetBaseUrl: "http://127.0.0.1:1/v1",
        dailyTokenLimit: 0,
        db,
      });
      await dp.start();
      const deadPort = dp.getActualPort();

      const requestBody = JSON.stringify({ model: "gpt-4o" });
      const res = await httpRequest({
        hostname: "127.0.0.1",
        port: deadPort,
        path: "/v1/chat/completions",
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(requestBody),
        },
      }, requestBody);

      assert.equal(res.status, 502);
      const json = JSON.parse(res.body);
      assert.ok(json.error.message.includes("unreachable") || json.error.message.includes("ECONNREFUSED"));

      await dp.stop();
    });
  });
});
