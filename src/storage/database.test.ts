import { describe, it, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import path from "path";
import os from "os";
import { TokenDatabase, TokenRecord, ModelPricing } from "./database";

function tmpDbPath(): string {
  return path.join(os.tmpdir(), `tokenmon-test-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
}

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function yesterdayStr(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

describe("TokenDatabase", () => {
  let db: TokenDatabase;
  let dbPath: string;

  before(() => {
    dbPath = tmpDbPath();
    db = new TokenDatabase(dbPath);
  });

  after(() => {
    db.close();
    try { fs.unlinkSync(dbPath); } catch {}
  });

  describe("insertRecord", () => {
    it("should insert a record and return an id", () => {
      const record: TokenRecord = {
        timestamp: new Date().toISOString(),
        source: "cursor",
        model: "gpt-4o",
        prompt_tokens: 100,
        completion_tokens: 50,
        total_tokens: 150,
        cached_tokens: 0,
      };
      const id = db.insertRecord(record);
      assert.equal(typeof id, "number");
      assert.ok(id > 0);
    });

    it("should auto-increment ids", () => {
      const record: TokenRecord = {
        timestamp: new Date().toISOString(),
        source: "trae",
        model: "gpt-4o-mini",
        prompt_tokens: 200,
        completion_tokens: 100,
        total_tokens: 300,
        cached_tokens: 0,
      };
      const id1 = db.insertRecord(record);
      const id2 = db.insertRecord(record);
      assert.equal(id2, id1 + 1);
    });
  });

  describe("getDailyStats", () => {
    it("should return aggregated stats for today", () => {
      const today = todayStr();
      const stats = db.getDailyStats(today);
      assert.equal(stats.date, today);
      assert.ok(stats.total_tokens > 0);
      assert.ok(stats.request_count > 0);
      assert.equal(stats.prompt_tokens + stats.completion_tokens, stats.total_tokens);
    });

    it("should return zero stats for a date with no records", () => {
      const stats = db.getDailyStats("2000-01-01");
      assert.equal(stats.date, "2000-01-01");
      assert.equal(stats.total_tokens, 0);
      assert.equal(stats.request_count, 0);
    });
  });

  describe("getRecentRecords", () => {
    it("should return records in descending order", () => {
      const records = db.getRecentRecords(10);
      assert.ok(records.length > 0);
      for (let i = 1; i < records.length; i++) {
        assert.ok(records[i - 1].id > records[i].id);
      }
    });

    it("should respect the limit parameter", () => {
      const records = db.getRecentRecords(1);
      assert.equal(records.length, 1);
    });

    it("should include all expected fields", () => {
      const records = db.getRecentRecords(1);
      const r = records[0];
      assert.ok("id" in r);
      assert.ok("timestamp" in r);
      assert.ok("source" in r);
      assert.ok("model" in r);
      assert.ok("prompt_tokens" in r);
      assert.ok("completion_tokens" in r);
      assert.ok("total_tokens" in r);
    });
  });

  describe("getDailyTotal", () => {
    it("should return the sum of total_tokens for today", () => {
      const today = todayStr();
      const total = db.getDailyTotal(today);
      assert.ok(total > 0);
      const stats = db.getDailyStats(today);
      assert.equal(total, stats.total_tokens);
    });

    it("should return 0 for a date with no records", () => {
      const total = db.getDailyTotal("2000-01-01");
      assert.equal(total, 0);
    });
  });
});

describe("TokenDatabase - Aggregation Queries", () => {
  let db: TokenDatabase;
  let dbPath: string;

  before(() => {
    dbPath = tmpDbPath();
    db = new TokenDatabase(dbPath);

    const today = todayStr();
    const yesterday = yesterdayStr();

    db.insertRecord({ timestamp: `${today}T10:00:00.000Z`, source: "cursor", model: "gpt-4o", prompt_tokens: 100, completion_tokens: 50, total_tokens: 150, cached_tokens: 0 });
    db.insertRecord({ timestamp: `${today}T11:00:00.000Z`, source: "cursor", model: "gpt-4o", prompt_tokens: 200, completion_tokens: 100, total_tokens: 300, cached_tokens: 0 });
    db.insertRecord({ timestamp: `${today}T12:00:00.000Z`, source: "trae", model: "gpt-4o-mini", prompt_tokens: 50, completion_tokens: 25, total_tokens: 75, cached_tokens: 0 });
    db.insertRecord({ timestamp: `${yesterday}T10:00:00.000Z`, source: "cursor", model: "gpt-4o", prompt_tokens: 500, completion_tokens: 250, total_tokens: 750, cached_tokens: 0 });
    db.insertRecord({ timestamp: `${yesterday}T14:00:00.000Z`, source: "windsurf", model: "gpt-3.5-turbo", prompt_tokens: 80, completion_tokens: 40, total_tokens: 120, cached_tokens: 0 });
  });

  after(() => {
    db.close();
    try { fs.unlinkSync(dbPath); } catch {}
  });

  describe("getStatsByModel", () => {
    it("should group stats by model", () => {
      const today = todayStr();
      const stats = db.getStatsByModel(today, today);
      assert.ok(stats.length >= 2);

      const gpt4o = stats.find(s => s.model === "gpt-4o");
      assert.ok(gpt4o);
      assert.equal(gpt4o.prompt_tokens, 300);
      assert.equal(gpt4o.completion_tokens, 150);
      assert.equal(gpt4o.total_tokens, 450);
      assert.equal(gpt4o.request_count, 2);

      const mini = stats.find(s => s.model === "gpt-4o-mini");
      assert.ok(mini);
      assert.equal(mini.total_tokens, 75);
      assert.equal(mini.request_count, 1);
    });

    it("should filter by date range", () => {
      const yesterday = yesterdayStr();
      const stats = db.getStatsByModel(yesterday, yesterday);
      assert.ok(stats.length >= 2);
      const turbo = stats.find(s => s.model === "gpt-3.5-turbo");
      assert.ok(turbo);
      assert.equal(turbo.total_tokens, 120);
    });

    it("should return all models when no date range specified", () => {
      const stats = db.getStatsByModel();
      assert.ok(stats.length >= 3);
    });
  });

  describe("getStatsBySource", () => {
    it("should group stats by source", () => {
      const today = todayStr();
      const stats = db.getStatsBySource(today, today);
      assert.ok(stats.length >= 2);

      const cursor = stats.find(s => s.source === "cursor");
      assert.ok(cursor);
      assert.equal(cursor.total_tokens, 450);
      assert.equal(cursor.request_count, 2);

      const trae = stats.find(s => s.source === "trae");
      assert.ok(trae);
      assert.equal(trae.total_tokens, 75);
    });

    it("should filter by date range", () => {
      const yesterday = yesterdayStr();
      const stats = db.getStatsBySource(yesterday, yesterday);
      const windsurf = stats.find(s => s.source === "windsurf");
      assert.ok(windsurf);
      assert.equal(windsurf.total_tokens, 120);
    });
  });

  describe("getWeeklyStats", () => {
    it("should return daily stats for the last 7 days", () => {
      const stats = db.getWeeklyStats();
      assert.ok(Array.isArray(stats));
      assert.ok(stats.length >= 1);
      for (const s of stats) {
        assert.ok("date" in s);
        assert.ok("total_tokens" in s);
        assert.ok("request_count" in s);
      }
    });
  });

  describe("getMonthlyStats", () => {
    it("should return daily stats for the current month", () => {
      const stats = db.getMonthlyStats();
      assert.ok(Array.isArray(stats));
      assert.ok(stats.length >= 1);
    });
  });

  describe("getCostEstimate", () => {
    it("should calculate cost based on model pricing", () => {
      const today = todayStr();
      const pricing: ModelPricing = {
        "gpt-4o": { input_price: 0.005, output_price: 0.015 },
        "gpt-4o-mini": { input_price: 0.00015, output_price: 0.0006 },
      };

      const cost = db.getCostEstimate(today, today, pricing);
      assert.ok(cost.total_cost > 0);
      assert.ok(cost.by_model.length >= 2);

      const gpt4o = cost.by_model.find(m => m.model === "gpt-4o");
      assert.ok(gpt4o);
      assert.equal(gpt4o.input_cost, (300 / 1000) * 0.005);
      assert.equal(gpt4o.output_cost, (150 / 1000) * 0.015);
      assert.equal(gpt4o.total_cost, gpt4o.input_cost + gpt4o.output_cost);
    });

    it("should return zero cost for models without pricing", () => {
      const today = todayStr();
      const pricing: ModelPricing = {};
      const cost = db.getCostEstimate(today, today, pricing);
      assert.equal(cost.total_cost, 0);
      for (const m of cost.by_model) {
        assert.equal(m.total_cost, 0);
      }
    });

    it("should sum total_cost across all models", () => {
      const today = todayStr();
      const pricing: ModelPricing = {
        "gpt-4o": { input_price: 0.005, output_price: 0.015 },
        "gpt-4o-mini": { input_price: 0.00015, output_price: 0.0006 },
      };
      const cost = db.getCostEstimate(today, today, pricing);
      const sum = cost.by_model.reduce((s, m) => s + m.total_cost, 0);
      assert.ok(Math.abs(cost.total_cost - sum) < 1e-10);
    });
  });
});
