#!/usr/bin/env node

import { Command } from "commander";
import chalk from "chalk";
import * as http from "http";
import * as fs from "fs";
import { TokenDatabase } from "../storage/database";
import { getConfig, getConfigManager, TokenMonConfig } from "../config";

const VERSION = "1.0.0";

function cleanup(): void {
  getConfigManager().stopWatching();
}

function openDatabase(): TokenDatabase {
  try {
    return new TokenDatabase();
  } catch (err: any) {
    console.log(chalk.red(`✗ Failed to open database: ${err.message}`));
    cleanup();
    process.exit(1);
  }
}

function formatNumber(n: number): string {
  return n.toLocaleString("en-US");
}

function formatCost(cost: number): string {
  if (cost < 0.01) return "$" + cost.toFixed(6);
  return "$" + cost.toFixed(4);
}

function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function monthRange(): { start: string; end: string } {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return { start: `${y}-${m}-01`, end: todayStr() };
}

function padRight(s: string, len: number): string {
  return s.length >= len ? s : s + " ".repeat(len - s.length);
}

function printTable(headers: string[], rows: string[][]): void {
  const colWidths = headers.map((h, i) => {
    const maxData = rows.reduce((max, row) => Math.max(max, (row[i] || "").length), 0);
    return Math.max(h.length, maxData) + 2;
  });

  const headerLine = headers.map((h, i) => padRight(h, colWidths[i])).join("");
  const separator = colWidths.map((w) => "-".repeat(w)).join("");

  console.log(chalk.dim(separator));
  console.log(chalk.bold(headerLine));
  console.log(chalk.dim(separator));
  for (const row of rows) {
    console.log(row.map((cell, i) => padRight(cell, colWidths[i])).join(""));
  }
  console.log(chalk.dim(separator));
}

function printDailyLimitWarning(config: TokenMonConfig, dailyTotal: number): void {
  if (config.dailyTokenLimit > 0 && dailyTotal >= config.dailyTokenLimit) {
    const pct = ((dailyTotal / config.dailyTokenLimit) * 100).toFixed(1);
    console.log("");
    console.log(
      chalk.red.bold("⚠ WARNING: ") +
        chalk.red(
          `Daily token limit reached! ${formatNumber(dailyTotal)} / ${formatNumber(config.dailyTokenLimit)} (${pct}%)`
        )
    );
  }
}

function checkProxyStatus(config: TokenMonConfig): Promise<{ running: boolean; latencyMs?: number }> {
  return new Promise((resolve) => {
    const start = Date.now();
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: config.proxyPort,
        path: "/health",
        method: "GET",
        timeout: 2000,
      },
      (res) => {
        res.resume();
        resolve({ running: res.statusCode !== undefined, latencyMs: Date.now() - start });
      }
    );
    req.on("error", () => resolve({ running: false }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ running: false });
    });
    req.end();
  });
}

const program = new Command();

program
  .name("tokenmon")
  .description("Token usage monitor for LLM API")
  .version(VERSION);

program
  .command("start")
  .description("Start proxy server and web dashboard")
  .action(async () => {
    const config = getConfig();
    console.log(chalk.bold.cyan("TokenMon - Starting services..."));
    console.log("");

    try {
      const { ProxyServer } = require("../proxy/server");
      const db = new TokenDatabase();
      const proxy = new ProxyServer({
        port: config.proxyPort,
        targetBaseUrl: config.targetBaseUrl,
        dailyTokenLimit: config.dailyTokenLimit,
        db,
      });
      await proxy.start();
      console.log(chalk.green("✓") + ` Proxy server listening on port ${chalk.bold(String(config.proxyPort))}`);
    } catch (err: any) {
      console.log(chalk.red("✗") + ` Failed to start proxy server: ${err.message}`);
    }

    try {
      const { startWebServer } = require("../web/server");
      await startWebServer(config);
      console.log(chalk.green("✓") + ` Dashboard available at ${chalk.bold(`http://localhost:${config.dashboardPort}`)}`);
    } catch (err: any) {
      console.log(chalk.red("✗") + ` Failed to start dashboard: ${err.message}`);
    }

    console.log("");
    console.log(chalk.dim("Press Ctrl+C to stop all services."));
  });

program
  .command("today")
  .description("Show today's token usage summary")
  .action(() => {
    const config = getConfig();
    const db = openDatabase();
    const today = todayStr();

    try {
      const stats = db.getDailyStats(today);
      const modelStats = db.getStatsByModel(today, today);
      const sourceStats = db.getStatsBySource(today, today);
      const pricingMap: Record<string, { input_price: number; output_price: number }> = {};
      for (const [model, p] of Object.entries(config.modelPricing)) {
        pricingMap[model] = { input_price: p.inputPrice, output_price: p.outputPrice };
      }
      const cost = db.getCostEstimate(today, today, pricingMap);

      console.log("");
      console.log(chalk.bold.cyan("📊 Today's Token Usage") + chalk.dim(` (${today})`));
      console.log("");

      console.log(
        `  ${chalk.bold("Input:")}  ${formatNumber(stats.prompt_tokens)}` +
          `   ${chalk.bold("Output:")} ${formatNumber(stats.completion_tokens)}` +
          `   ${chalk.bold("Cached:")} ${formatNumber(stats.cached_tokens)}` +
          `   ${chalk.bold("Total:")} ${formatNumber(stats.total_tokens)}` +
          `   ${chalk.bold("Requests:")} ${stats.request_count}`
      );

      if (cost.total_cost > 0) {
        console.log(`  ${chalk.bold("Estimated Cost:")} ${chalk.yellow(formatCost(cost.total_cost))}`);
      }

      if (modelStats.length > 0) {
        console.log("");
        console.log(chalk.bold("  By Model:"));
        const headers = ["Model", "Input", "Output", "Cached", "Total", "Requests"];
        const rows = modelStats.map((m) => [
          m.model,
          formatNumber(m.prompt_tokens),
          formatNumber(m.completion_tokens),
          formatNumber(m.cached_tokens),
          formatNumber(m.total_tokens),
          String(m.request_count),
        ]);
        printTable(headers, rows);
      }

      if (sourceStats.length > 0) {
        console.log("");
        console.log(chalk.bold("  By Source:"));
        const headers = ["Source", "Input", "Output", "Cached", "Total", "Requests"];
        const rows = sourceStats.map((s) => [
          s.source,
          formatNumber(s.prompt_tokens),
          formatNumber(s.completion_tokens),
          formatNumber(s.cached_tokens),
          formatNumber(s.total_tokens),
          String(s.request_count),
        ]);
        printTable(headers, rows);
      }

      printDailyLimitWarning(config, stats.total_tokens);
      console.log("");
    } finally {
      db.close();
      cleanup();
    }
  });

program
  .command("history")
  .description("Show daily token usage history")
  .option("-d, --days <number>", "number of days to show", "7")
  .action((opts: { days: string }) => {
    const db = openDatabase();
    const days = Math.max(1, Math.min(365, parseInt(opts.days, 10) || 7));

    try {
      const allStats: Array<{
        date: string;
        prompt_tokens: number;
        completion_tokens: number;
        total_tokens: number;
        cached_tokens: number;
        request_count: number;
      }> = [];

      for (let i = days - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(d.getDate() - i);
        const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const stats = db.getDailyStats(dateStr);
        allStats.push(stats);
      }

      console.log("");
      console.log(chalk.bold.cyan(`📅 Token Usage History (last ${days} days)`));
      console.log("");

      const headers = ["Date", "Input", "Output", "Cached", "Total", "Requests"];
      const rows = allStats.map((s) => [
        s.date,
        formatNumber(s.prompt_tokens),
        formatNumber(s.completion_tokens),
        formatNumber(s.cached_tokens),
        formatNumber(s.total_tokens),
        String(s.request_count),
      ]);
      printTable(headers, rows);

      const totalInput = allStats.reduce((sum, s) => sum + s.prompt_tokens, 0);
      const totalOutput = allStats.reduce((sum, s) => sum + s.completion_tokens, 0);
      const totalCached = allStats.reduce((sum, s) => sum + s.cached_tokens, 0);
      const totalAll = allStats.reduce((sum, s) => sum + s.total_tokens, 0);
      const totalReqs = allStats.reduce((sum, s) => sum + s.request_count, 0);

      console.log(
        chalk.bold(
          `  Total: Input ${formatNumber(totalInput)}  Output ${formatNumber(totalOutput)}  Cached ${formatNumber(totalCached)}  All ${formatNumber(totalAll)}  Requests ${totalReqs}`
        )
      );
      console.log("");
    } finally {
      db.close();
      cleanup();
    }
  });

program
  .command("cost")
  .description("Show cost estimate")
  .option("-m, --month", "show current month cost estimate")
  .option("-d, --days <number>", "show cost estimate for last N days")
  .option("--start <date>", "start date (YYYY-MM-DD)")
  .option("--end <date>", "end date (YYYY-MM-DD)")
  .action((opts: { month?: boolean; days?: string; start?: string; end?: string }) => {
    const config = getConfig();
    const db = openDatabase();

    try {
      let startDate: string;
      let endDate: string;
      let label: string;

      if (opts.start && opts.end) {
        startDate = opts.start;
        endDate = opts.end;
        label = `${startDate} ~ ${endDate}`;
      } else if (opts.days) {
        const n = parseInt(opts.days, 10) || 7;
        const d = new Date();
        d.setDate(d.getDate() - n + 1);
        startDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        endDate = todayStr();
        label = `Last ${n} days`;
      } else {
        const range = monthRange();
        startDate = range.start;
        endDate = range.end;
        label = `Current month (${startDate} ~ ${endDate})`;
      }

      const pricingMap: Record<string, { input_price: number; output_price: number }> = {};
      for (const [model, p] of Object.entries(config.modelPricing)) {
        pricingMap[model] = { input_price: p.inputPrice, output_price: p.outputPrice };
      }

      const cost = db.getCostEstimate(startDate, endDate, pricingMap);
      const sourceStats = db.getStatsBySource(startDate, endDate);

      console.log("");
      console.log(chalk.bold.cyan("💰 Cost Estimate") + chalk.dim(` — ${label}`));
      console.log("");

      if (cost.by_model.length > 0) {
        console.log(chalk.bold("  By Model:"));
        const headers = ["Model", "Input Tokens", "Output Tokens", "Cached Tokens", "Input Cost", "Output Cost", "Total Cost"];
        const rows = cost.by_model.map((m) => [
          m.model,
          formatNumber(m.prompt_tokens),
          formatNumber(m.completion_tokens),
          formatNumber(m.cached_tokens),
          formatCost(m.input_cost),
          formatCost(m.output_cost),
          formatCost(m.total_cost),
        ]);
        printTable(headers, rows);
      }

      console.log("");
      console.log(
        `  ${chalk.bold("Total Estimated Cost:")} ${chalk.yellow(formatCost(cost.total_cost))}`
      );

      const unknownModels = cost.by_model.filter(
        (m) => !config.modelPricing[m.model]
      );
      if (unknownModels.length > 0) {
        console.log("");
        console.log(
          chalk.yellow(
            `  ⚠ Models without pricing config: ${unknownModels.map((m) => m.model).join(", ")}`
          )
        );
        console.log(
          chalk.dim(`    Add pricing in ${getConfigManager().getConfigPath()} to include them in cost estimates.`)
        );
      }

      if (sourceStats.length > 0) {
        console.log("");
        console.log(chalk.bold("  By Source:"));
        const headers = ["Source", "Input", "Output", "Cached", "Total", "Requests"];
        const rows = sourceStats.map((s) => [
          s.source,
          formatNumber(s.prompt_tokens),
          formatNumber(s.completion_tokens),
          formatNumber(s.cached_tokens),
          formatNumber(s.total_tokens),
          String(s.request_count),
        ]);
        printTable(headers, rows);
      }

      console.log("");
    } finally {
      db.close();
      cleanup();
    }
  });

program
  .command("status")
  .description("Show proxy server status")
  .action(async () => {
    const config = getConfig();
    const db = openDatabase();

    try {
      console.log("");
      console.log(chalk.bold.cyan("🔧 TokenMon Status"));
      console.log("");

      const proxyStatus = await checkProxyStatus(config);
      if (proxyStatus.running) {
        console.log(
          `  ${chalk.bold("Proxy:")}     ${chalk.green("● Running")} (port ${config.proxyPort}, ${proxyStatus.latencyMs}ms)`
        );
      } else {
        console.log(
          `  ${chalk.bold("Proxy:")}     ${chalk.red("● Stopped")} (port ${config.proxyPort})`
        );
      }

      const dashStatus = await new Promise<{ running: boolean; latencyMs?: number }>((resolve) => {
        const start = Date.now();
        const req = http.request(
          { hostname: "127.0.0.1", port: config.dashboardPort, path: "/", method: "GET", timeout: 2000 },
          (res) => {
            res.resume();
            resolve({ running: res.statusCode !== undefined, latencyMs: Date.now() - start });
          }
        );
        req.on("error", () => resolve({ running: false }));
        req.on("timeout", () => { req.destroy(); resolve({ running: false }); });
        req.end();
      });

      if (dashStatus.running) {
        console.log(
          `  ${chalk.bold("Dashboard:")} ${chalk.green("● Running")} (port ${config.dashboardPort}, ${dashStatus.latencyMs}ms)`
        );
      } else {
        console.log(
          `  ${chalk.bold("Dashboard:")} ${chalk.red("● Stopped")} (port ${config.dashboardPort})`
        );
      }

      console.log("");
      console.log(chalk.bold("  Configuration:"));
      console.log(`    Target API:    ${config.targetBaseUrl}`);
      console.log(`    Config file:   ${getConfigManager().getConfigPath()}`);
      if (config.dailyTokenLimit > 0) {
        console.log(`    Daily limit:   ${formatNumber(config.dailyTokenLimit)}`);
      }

      const today = todayStr();
      const todayStats = db.getDailyStats(today);
      const recentRecords = db.getRecentRecords(1);
      const totalRecords = recentRecords.length > 0 ? recentRecords[0].id : 0;

      console.log("");
      console.log(chalk.bold("  Data:"));
      console.log(`    Today's tokens: ${formatNumber(todayStats.total_tokens)} (input ${formatNumber(todayStats.prompt_tokens)}, cached ${formatNumber(todayStats.cached_tokens)}, ${todayStats.request_count} requests)`);
      console.log(`    Total records:  ${totalRecords}`);

      printDailyLimitWarning(config, todayStats.total_tokens);
      console.log("");
    } finally {
      db.close();
      cleanup();
    }
  });

const configCmd = program
  .command("config")
  .description("View or modify configuration");

configCmd
  .command("show")
  .description("Show current configuration")
  .action(() => {
    const config = getConfig();
    const configPath = getConfigManager().getConfigPath();

    console.log("");
    console.log(chalk.bold.cyan("⚙ Configuration") + chalk.dim(` (${configPath})`));
    console.log("");
    console.log(`  ${chalk.bold("proxyPort:")}       ${config.proxyPort}`);
    console.log(`  ${chalk.bold("dashboardPort:")}   ${config.dashboardPort}`);
    console.log(`  ${chalk.bold("targetBaseUrl:")}   ${config.targetBaseUrl}`);
    console.log(`  ${chalk.bold("dailyTokenLimit:")} ${config.dailyTokenLimit === 0 ? "unlimited" : formatNumber(config.dailyTokenLimit)}`);
    console.log("");
    console.log(chalk.bold("  Model Pricing:"));

    const headers = ["Model", "Input ($/1K tokens)", "Output ($/1K tokens)"];
    const rows = Object.entries(config.modelPricing).map(([model, p]) => [
      model,
      String(p.inputPrice),
      String(p.outputPrice),
    ]);
    if (rows.length > 0) {
      printTable(headers, rows);
    } else {
      console.log(chalk.dim("    No model pricing configured."));
    }
    console.log("");
    cleanup();
  });

configCmd
  .command("set <key> <value>")
  .description("Set a configuration value (e.g. tokenmon config set proxyPort 8080)")
  .action((key: string, value: string) => {
    const configPath = getConfigManager().getConfigPath();

    let fileConfig: Record<string, unknown> = {};
    if (fs.existsSync(configPath)) {
      try {
        fileConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      } catch {
        fileConfig = {};
      }
    }

    const numberKeys = ["proxyPort", "dashboardPort", "dailyTokenLimit"];
    if (numberKeys.includes(key)) {
      const num = parseInt(value, 10);
      if (isNaN(num)) {
        console.log(chalk.red(`✗ Invalid number value: ${value}`));
        process.exit(1);
      }
      fileConfig[key] = num;
    } else if (key === "targetBaseUrl") {
      fileConfig[key] = value;
    } else {
      console.log(chalk.red(`✗ Unknown config key: ${key}`));
      console.log(chalk.dim(`  Valid keys: proxyPort, dashboardPort, targetBaseUrl, dailyTokenLimit`));
      process.exit(1);
    }

    fs.writeFileSync(configPath, JSON.stringify(fileConfig, null, 2), "utf-8");
    console.log(chalk.green(`✓ Set ${chalk.bold(key)} = ${chalk.bold(value)}`));
    console.log(chalk.dim(`  Config saved to ${configPath}`));

    getConfigManager().reload();
    cleanup();
  });

configCmd
  .command("set-price <model> <inputPrice> <outputPrice>")
  .description("Set pricing for a model (e.g. tokenmon config set-price gpt-4o 0.005 0.015)")
  .action((model: string, inputPrice: string, outputPrice: string) => {
    const configPath = getConfigManager().getConfigPath();

    let fileConfig: Record<string, unknown> = {};
    if (fs.existsSync(configPath)) {
      try {
        fileConfig = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      } catch {
        fileConfig = {};
      }
    }

    const input = parseFloat(inputPrice);
    const output = parseFloat(outputPrice);
    if (isNaN(input) || isNaN(output)) {
      console.log(chalk.red("✗ Invalid price values. Must be numbers."));
      process.exit(1);
    }

    if (!fileConfig.modelPricing || typeof fileConfig.modelPricing !== "object") {
      fileConfig.modelPricing = {};
    }
    (fileConfig.modelPricing as Record<string, unknown>)[model] = {
      inputPrice: input,
      outputPrice: output,
    };

    fs.writeFileSync(configPath, JSON.stringify(fileConfig, null, 2), "utf-8");
    console.log(chalk.green(`✓ Set pricing for ${chalk.bold(model)}: input=${input}, output=${output} ($/1K tokens)`));
    console.log(chalk.dim(`  Config saved to ${configPath}`));

    getConfigManager().reload();
    cleanup();
  });

program.parse(process.argv);
