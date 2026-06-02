import express from "express";
import path from "path";
import http from "http";
import { WebSocketServer, WebSocket } from "ws";
import { TokenDatabase } from "../storage/database";
import { TokenMonConfig } from "../config";

const POLL_INTERVAL = 2000;

export function startWebServer(config: TokenMonConfig): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const db = new TokenDatabase();
    const app = express();

    app.use(express.static(path.join(__dirname, "public")));

    app.get("/api/stats/today", (_req, res) => {
      const today = new Date().toISOString().slice(0, 10);
      const stats = db.getDailyStats(today);
      res.json({
        ...stats,
        dailyTokenLimit: config.dailyTokenLimit,
      });
    });

    app.get("/api/stats/weekly", (_req, res) => {
      res.json(db.getWeeklyStats());
    });

    app.get("/api/stats/monthly", (_req, res) => {
      res.json(db.getMonthlyStats());
    });

    app.get("/api/stats/by-model", (req, res) => {
      const { start, end } = req.query;
      res.json(
        db.getStatsByModel(
          start as string | undefined,
          end as string | undefined
        )
      );
    });

    app.get("/api/stats/by-source", (req, res) => {
      const { start, end } = req.query;
      res.json(
        db.getStatsBySource(
          start as string | undefined,
          end as string | undefined
        )
      );
    });

    app.get("/api/cost", (req, res) => {
      const { start, end } = req.query;
      const startDate =
        (start as string) || new Date().toISOString().slice(0, 10);
      const endDate =
        (end as string) || new Date().toISOString().slice(0, 10);
      const pricingMap: Record<
        string,
        { input_price: number; output_price: number }
      > = {};
      for (const [model, p] of Object.entries(config.modelPricing)) {
        pricingMap[model] = {
          input_price: p.inputPrice,
          output_price: p.outputPrice,
        };
      }
      res.json(db.getCostEstimate(startDate, endDate, pricingMap));
    });

    app.get("/api/records/recent", (req, res) => {
      const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
      res.json(db.getRecentRecords(limit));
    });

    const server = http.createServer(app);
    const wss = new WebSocketServer({ server });

    wss.on("connection", (ws) => {
      ws.send(JSON.stringify({ type: "connected" }));
    });

    const broadcast = (data: unknown) => {
      const message = JSON.stringify(data);
      wss.clients.forEach((client) => {
        if (client.readyState === WebSocket.OPEN) {
          client.send(message);
        }
      });
    };

    let lastKnownId = 0;
    try {
      const recent = db.getRecentRecords(1);
      if (recent.length > 0) lastKnownId = recent[0].id;
    } catch {
      // empty database
    }

    const pollTimer = setInterval(() => {
      try {
        const records = db.getRecentRecords(1);
        if (records.length === 0) return;

        const latestId = records[0].id;
        if (latestId <= lastKnownId) return;

        lastKnownId = latestId;
        const record = records[0];
        const today = new Date().toISOString().slice(0, 10);
        const dailyTotal = db.getDailyTotal(today);
        const thresholdExceeded =
          config.dailyTokenLimit > 0 && dailyTotal >= config.dailyTokenLimit;

        broadcast({
          type: "token-recorded",
          data: {
            record: {
              timestamp: record.timestamp,
              source: record.source,
              model: record.model,
              prompt_tokens: record.prompt_tokens,
              completion_tokens: record.completion_tokens,
              total_tokens: record.total_tokens,
              cached_tokens: record.cached_tokens,
            },
            id: record.id,
            dailyTotal,
            thresholdExceeded,
          },
        });

        if (thresholdExceeded) {
          broadcast({
            type: "threshold-exceeded",
            data: { dailyTotal, limit: config.dailyTokenLimit },
          });
        }
      } catch {
        // database error during poll
      }
    }, POLL_INTERVAL);

    server.on("close", () => clearInterval(pollTimer));
    server.on("error", reject);

    server.listen(config.dashboardPort, () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}
