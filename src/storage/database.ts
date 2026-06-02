import Database from "better-sqlite3";
import path from "path";
import os from "os";
import fs from "fs";

export interface TokenRecord {
  timestamp: string;
  source: string;
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
}

export interface TokenRecordWithId extends TokenRecord {
  id: number;
}

export interface DailyStats {
  date: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  request_count: number;
}

export interface ModelStats {
  model: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  request_count: number;
}

export interface SourceStats {
  source: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  request_count: number;
}

export interface ModelPricing {
  [model: string]: {
    input_price: number;
    output_price: number;
  };
}

export interface CostEstimate {
  total_cost: number;
  by_model: {
    model: string;
    input_cost: number;
    output_cost: number;
    total_cost: number;
    prompt_tokens: number;
    completion_tokens: number;
    cached_tokens: number;
  }[];
}

const DEFAULT_DB_DIR = path.join(os.homedir(), ".tokenmon");
const DEFAULT_DB_PATH = path.join(DEFAULT_DB_DIR, "data.db");

export class TokenDatabase {
  private db: Database.Database;

  constructor(dbPath?: string) {
    const resolvedPath = dbPath ?? DEFAULT_DB_PATH;
    const dir = path.dirname(resolvedPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new Database(resolvedPath);
    try {
      this.db.pragma("journal_mode = WAL");
    } catch {
      // WAL mode may fail on paths with non-ASCII characters on Windows
    }
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS token_records (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'unknown',
        model TEXT NOT NULL,
        prompt_tokens INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        cached_tokens INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.migrate();
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_token_records_timestamp
      ON token_records (timestamp)
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_token_records_model
      ON token_records (model)
    `);
    this.db.exec(`
      CREATE INDEX IF NOT EXISTS idx_token_records_source
      ON token_records (source)
    `);
  }

  private migrate(): void {
    const columns = this.db
      .prepare("PRAGMA table_info(token_records)")
      .all() as { name: string }[];
    if (!columns.some((c) => c.name === "cached_tokens")) {
      this.db.exec(
        "ALTER TABLE token_records ADD COLUMN cached_tokens INTEGER NOT NULL DEFAULT 0"
      );
    }
  }

  insertRecord(record: TokenRecord): number {
    const stmt = this.db.prepare(`
      INSERT INTO token_records (timestamp, source, model, prompt_tokens, completion_tokens, total_tokens, cached_tokens)
      VALUES (@timestamp, @source, @model, @prompt_tokens, @completion_tokens, @total_tokens, @cached_tokens)
    `);
    const result = stmt.run(record);
    return result.lastInsertRowid as number;
  }

  getDailyStats(date: string): DailyStats {
    const stmt = this.db.prepare(`
      SELECT
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
        COUNT(*) AS request_count
      FROM token_records
      WHERE DATE(timestamp) = ?
    `);
    const row = stmt.get(date) as Omit<DailyStats, "date"> | undefined;
    return {
      date,
      prompt_tokens: row?.prompt_tokens ?? 0,
      completion_tokens: row?.completion_tokens ?? 0,
      total_tokens: row?.total_tokens ?? 0,
      cached_tokens: row?.cached_tokens ?? 0,
      request_count: row?.request_count ?? 0,
    };
  }

  getWeeklyStats(): DailyStats[] {
    const stmt = this.db.prepare(`
      SELECT
        DATE(timestamp) AS date,
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
        COUNT(*) AS request_count
      FROM token_records
      WHERE DATE(timestamp) >= DATE('now', '-6 days')
        AND DATE(timestamp) <= DATE('now')
      GROUP BY DATE(timestamp)
      ORDER BY date ASC
    `);
    return stmt.all() as DailyStats[];
  }

  getMonthlyStats(): DailyStats[] {
    const stmt = this.db.prepare(`
      SELECT
        DATE(timestamp) AS date,
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
        COUNT(*) AS request_count
      FROM token_records
      WHERE STRFTIME('%Y-%m', timestamp) = STRFTIME('%Y-%m', 'now')
      GROUP BY DATE(timestamp)
      ORDER BY date ASC
    `);
    return stmt.all() as DailyStats[];
  }

  getStatsByModel(startDate?: string, endDate?: string): ModelStats[] {
    let sql = `
      SELECT
        model,
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
        COUNT(*) AS request_count
      FROM token_records
    `;
    const conditions: string[] = [];
    const params: string[] = [];

    if (startDate) {
      conditions.push("DATE(timestamp) >= ?");
      params.push(startDate);
    }
    if (endDate) {
      conditions.push("DATE(timestamp) <= ?");
      params.push(endDate);
    }
    if (conditions.length > 0) {
      sql += " WHERE " + conditions.join(" AND ");
    }
    sql += " GROUP BY model ORDER BY total_tokens DESC";

    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as ModelStats[];
  }

  getStatsBySource(startDate?: string, endDate?: string): SourceStats[] {
    let sql = `
      SELECT
        source,
        COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
        COALESCE(SUM(total_tokens), 0) AS total_tokens,
        COALESCE(SUM(cached_tokens), 0) AS cached_tokens,
        COUNT(*) AS request_count
      FROM token_records
    `;
    const conditions: string[] = [];
    const params: string[] = [];

    if (startDate) {
      conditions.push("DATE(timestamp) >= ?");
      params.push(startDate);
    }
    if (endDate) {
      conditions.push("DATE(timestamp) <= ?");
      params.push(endDate);
    }
    if (conditions.length > 0) {
      sql += " WHERE " + conditions.join(" AND ");
    }
    sql += " GROUP BY source ORDER BY total_tokens DESC";

    const stmt = this.db.prepare(sql);
    return stmt.all(...params) as SourceStats[];
  }

  getCostEstimate(startDate: string, endDate: string, pricing: ModelPricing): CostEstimate {
    const modelStats = this.getStatsByModel(startDate, endDate);
    const by_model = modelStats.map((ms) => {
      const price = pricing[ms.model];
      const input_cost = price ? (ms.prompt_tokens / 1000) * price.input_price : 0;
      const output_cost = price ? (ms.completion_tokens / 1000) * price.output_price : 0;
      return {
        model: ms.model,
        input_cost,
        output_cost,
        total_cost: input_cost + output_cost,
        prompt_tokens: ms.prompt_tokens,
        completion_tokens: ms.completion_tokens,
        cached_tokens: ms.cached_tokens,
      };
    });
    const total_cost = by_model.reduce((sum, m) => sum + m.total_cost, 0);
    return { total_cost, by_model };
  }

  getRecentRecords(limit: number): TokenRecordWithId[] {
    const stmt = this.db.prepare(`
      SELECT id, timestamp, source, model, prompt_tokens, completion_tokens, total_tokens, cached_tokens
      FROM token_records
      ORDER BY id DESC
      LIMIT ?
    `);
    return stmt.all(limit) as TokenRecordWithId[];
  }

  getDailyTotal(date: string): number {
    const stmt = this.db.prepare(`
      SELECT COALESCE(SUM(total_tokens), 0) AS total
      FROM token_records
      WHERE DATE(timestamp) = ?
    `);
    const row = stmt.get(date) as { total: number } | undefined;
    return row?.total ?? 0;
  }

  close(): void {
    this.db.close();
  }
}
