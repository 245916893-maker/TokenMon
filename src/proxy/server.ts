import * as http from "http";
import * as https from "https";
import { URL } from "url";
import { EventEmitter } from "events";
import { TokenDatabase, TokenRecord } from "../storage/database";

export interface ProxyServerOptions {
  port: number;
  targetBaseUrl: string;
  dailyTokenLimit: number;
  db: TokenDatabase;
}

export interface TokenRecordEvent {
  record: TokenRecord;
  id: number;
  dailyTotal: number;
  thresholdExceeded: boolean;
}

interface TokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
}

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function parseSource(req: http.IncomingMessage, querySource?: string): string {
  const headerSource = req.headers["x-tokenmon-source"];
  if (typeof headerSource === "string" && headerSource.length > 0) {
    return headerSource;
  }
  if (querySource && querySource.length > 0) {
    return querySource;
  }
  return "unknown";
}

const KNOWN_SOURCES = new Set([
  "trae", "vscode", "codebuddy", "workbuddy", "cursor", "cline",
  "copilot", "windsurf", "augment", "aider", "continue", "bolt",
  "opencode", "codex", "devin", "replit", "tabnine", "supermaven",
]);

function parseSourceFromPath(pathname: string): { source: string; cleanPath: string } {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length > 0) {
    const first = segments[0].toLowerCase();
    if (KNOWN_SOURCES.has(first)) {
      const cleanPath = "/" + segments.slice(1).join("/");
      return { source: first, cleanPath: cleanPath || "/" };
    }
  }
  return { source: "unknown", cleanPath: pathname };
}

function buildTargetUrl(targetBaseUrl: string, incomingPath: string): string {
  const target = new URL(targetBaseUrl);
  const basePath = target.pathname.replace(/\/+$/, "");

  let forwardPath: string;
  if (basePath && incomingPath.startsWith(basePath)) {
    forwardPath = incomingPath;
  } else if (basePath) {
    forwardPath = basePath + incomingPath;
  } else {
    forwardPath = incomingPath;
  }

  return target.origin + forwardPath;
}

function extractUsage(data: Record<string, unknown>): TokenUsage | null {
  const usage = data.usage as Record<string, unknown> | undefined;
  if (!usage) return null;

  const promptTokens =
    (typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined) ??
    (typeof usage.input_tokens === "number" ? usage.input_tokens : undefined);

  const completionTokens =
    (typeof usage.completion_tokens === "number" ? usage.completion_tokens : undefined) ??
    (typeof usage.output_tokens === "number" ? usage.output_tokens : undefined);

  if (promptTokens === undefined && completionTokens === undefined) return null;

  const prompt = promptTokens ?? 0;
  const completion = completionTokens ?? 0;
  const total =
    typeof usage.total_tokens === "number"
      ? usage.total_tokens
      : prompt + completion;

  let cached = 0;
  if (typeof usage.cached_tokens === "number") {
    cached = usage.cached_tokens;
  } else if (typeof usage.prompt_cache_hit_tokens === "number") {
    cached = usage.prompt_cache_hit_tokens;
  } else if (typeof usage.cache_read_input_tokens === "number") {
    cached = usage.cache_read_input_tokens;
  } else if (usage.prompt_tokens_details) {
    const details = usage.prompt_tokens_details as Record<string, unknown>;
    if (typeof details.cached_tokens === "number") {
      cached = details.cached_tokens;
    }
  }

  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    cached_tokens: cached,
  };
}

function extractModel(data: Record<string, unknown>): string {
  if (typeof data.model === "string" && data.model) return data.model;
  const message = data.message as Record<string, unknown> | undefined;
  if (message && typeof message.model === "string" && message.model) return message.model;
  return "";
}

export class ProxyServer extends EventEmitter {
  private server: http.Server | null = null;
  private options: ProxyServerOptions;

  constructor(options: ProxyServerOptions) {
    super();
    this.options = options;
  }

  getPort(): number {
    return this.options.port;
  }

  updateOptions(options: Partial<ProxyServerOptions>): void {
    Object.assign(this.options, options);
  }

  getActualPort(): number {
    if (!this.server) return this.options.port;
    const addr = this.server.address();
    if (typeof addr === "object" && addr) return addr.port;
    return this.options.port;
  }

  async start(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server = http.createServer((req, res) => {
        this.handleRequest(req, res).catch((err) => {
          this.sendError(
            res,
            500,
            "Internal proxy error: " + (err instanceof Error ? err.message : String(err))
          );
        });
      });

      this.server.on("error", reject);

      this.server.listen(this.options.port, () => {
        this.server?.removeListener("error", reject);
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    return new Promise((resolve) => {
      if (!this.server) {
        resolve();
        return;
      }
      this.server.close(() => resolve());
    });
  }

  private async handleRequest(
    clientReq: http.IncomingMessage,
    clientRes: http.ServerResponse
  ): Promise<void> {
    const parsedUrl = new URL(
      clientReq.url || "/",
      `http://${clientReq.headers.host || "localhost"}`
    );

    let source = parseSource(
      clientReq,
      parsedUrl.searchParams.get("_source") || undefined
    );

    parsedUrl.searchParams.delete("_source");
    let cleanPath = parsedUrl.pathname + parsedUrl.search;

    if (source === "unknown") {
      const pathResult = parseSourceFromPath(parsedUrl.pathname);
      if (pathResult.source !== "unknown") {
        source = pathResult.source;
        cleanPath = pathResult.cleanPath + parsedUrl.search;
      }
    }

    const body = await readBody(clientReq);

    let model = "";
    let isStream = false;
    if (body.length > 0) {
      try {
        const parsed = JSON.parse(body.toString("utf-8"));
        if (typeof parsed.model === "string") model = parsed.model;
        if (parsed.stream === true) isStream = true;
      } catch {
        // not JSON
      }
    }

    const targetUrlStr = buildTargetUrl(this.options.targetBaseUrl, cleanPath);
    const targetUrl = new URL(targetUrlStr);
    const isHttps = targetUrl.protocol === "https:";
    const transport = isHttps ? https : http;

    const forwardHeaders: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(clientReq.headers)) {
      const lower = key.toLowerCase();
      if (lower === "host" || lower === "x-tokenmon-source") continue;
      if (value !== undefined) forwardHeaders[key] = value;
    }
    forwardHeaders["host"] = targetUrl.host;
    if (body.length > 0) {
      forwardHeaders["content-length"] = body.length;
    }

    const proxyReqOptions: http.RequestOptions = {
      method: clientReq.method,
      hostname: targetUrl.hostname,
      port: targetUrl.port || (isHttps ? 443 : 80),
      path: targetUrl.pathname + targetUrl.search,
      headers: forwardHeaders,
    };

    const proxyReq = transport.request(proxyReqOptions, (proxyRes) => {
      if (isStream) {
        this.handleStreamResponse(proxyRes, clientRes, source, model);
      } else {
        this.handleNonStreamResponse(proxyRes, clientRes, source, model);
      }
    });

    proxyReq.on("error", (err) => {
      this.sendError(clientRes, 502, "Target API unreachable: " + err.message);
    });

    proxyReq.setTimeout(120000, () => {
      proxyReq.destroy(new Error("Request timeout"));
    });

    if (body.length > 0) {
      proxyReq.write(body);
    }
    proxyReq.end();
  }

  private handleNonStreamResponse(
    proxyRes: http.IncomingMessage,
    clientRes: http.ServerResponse,
    source: string,
    model: string
  ): void {
    const chunks: Buffer[] = [];

    proxyRes.on("data", (chunk: Buffer) => chunks.push(chunk));

    proxyRes.on("end", () => {
      const responseBody = Buffer.concat(chunks);

      clientRes.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      clientRes.end(responseBody);

      if (
        proxyRes.statusCode &&
        proxyRes.statusCode >= 200 &&
        proxyRes.statusCode < 300
      ) {
        try {
          const json = JSON.parse(responseBody.toString("utf-8"));
          const rawUsage = json.usage;
          if (rawUsage) {
            console.log(`[TokenMon Debug] Raw usage from API:`, JSON.stringify(rawUsage, null, 2));
          }
          const usage = extractUsage(json);
          if (usage) {
            const resolvedModel = extractModel(json) || model;
            this.recordTokenUsage(source, resolvedModel, usage);
          }
        } catch {
          // not JSON response
        }
      }
    });

    proxyRes.on("error", () => {
      if (!clientRes.headersSent) {
        this.sendError(clientRes, 502, "Error reading response from target API");
      } else {
        clientRes.end();
      }
    });
  }

  private handleStreamResponse(
    proxyRes: http.IncomingMessage,
    clientRes: http.ServerResponse,
    source: string,
    model: string
  ): void {
    const responseHeaders: http.OutgoingHttpHeaders = {};
    for (const [key, value] of Object.entries(proxyRes.headers)) {
      if (key.toLowerCase() === "content-length") continue;
      if (value !== undefined) responseHeaders[key] = value;
    }
    responseHeaders["transfer-encoding"] = "chunked";

    clientRes.writeHead(proxyRes.statusCode || 502, responseHeaders);

    let lastUsage: TokenUsage | null = null;
    let resolvedModel = model;
    let buffer = "";

    let anthropicInputTokens = 0;
    let anthropicOutputTokens = 0;
    let anthropicCachedTokens = 0;
    let isAnthropicStream = false;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) return;
      const data = trimmed.slice(5).trim();
      if (data === "[DONE]") return;

      try {
        const json = JSON.parse(data);

        const eventType = typeof json.type === "string" ? json.type : "";

        if (eventType === "message_start") {
          isAnthropicStream = true;
          const message = json.message as Record<string, unknown> | undefined;
          if (message) {
            const m = extractModel(message);
            if (m) resolvedModel = m;
            const usage = message.usage as Record<string, unknown> | undefined;
            if (usage) {
              console.log(`[TokenMon Debug] Anthropic message_start usage:`, JSON.stringify(usage, null, 2));
              if (typeof usage.input_tokens === "number") anthropicInputTokens = usage.input_tokens;
              if (typeof usage.cache_read_input_tokens === "number") anthropicCachedTokens = usage.cache_read_input_tokens;
            }
          }
          return;
        }

        if (eventType === "message_delta") {
          isAnthropicStream = true;
          const usage = json.usage as Record<string, unknown> | undefined;
          if (usage) {
            console.log(`[TokenMon Debug] Anthropic message_delta usage:`, JSON.stringify(usage, null, 2));
            if (typeof usage.output_tokens === "number") {
              anthropicOutputTokens = usage.output_tokens;
            }
          }
          return;
        }

        const m = extractModel(json);
        if (m) resolvedModel = m;

        const rawUsage = json.usage;
        if (rawUsage) {
          console.log(`[TokenMon Debug] Stream chunk usage:`, JSON.stringify(rawUsage, null, 2));
        }

        const usage = extractUsage(json);
        if (usage) {
          lastUsage = usage;
        }
      } catch {
        // not valid JSON line
      }
    };

    proxyRes.on("data", (chunk: Buffer) => {
      clientRes.write(chunk);

      buffer += chunk.toString("utf-8");
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const line of lines) {
        processLine(line);
      }
    });

    proxyRes.on("end", () => {
      if (buffer.trim()) {
        processLine(buffer);
      }

      if (isAnthropicStream && (anthropicInputTokens > 0 || anthropicOutputTokens > 0)) {
        lastUsage = {
          prompt_tokens: anthropicInputTokens,
          completion_tokens: anthropicOutputTokens,
          total_tokens: anthropicInputTokens + anthropicOutputTokens,
          cached_tokens: anthropicCachedTokens,
        };
      }

      clientRes.end();

      if (lastUsage) {
        this.recordTokenUsage(source, resolvedModel, lastUsage);
      }
    });

    proxyRes.on("error", () => {
      if (!clientRes.headersSent) {
        this.sendError(clientRes, 502, "Error reading stream from target API");
      } else {
        clientRes.end();
      }
    });
  }

  private recordTokenUsage(
    source: string,
    model: string,
    usage: TokenUsage
  ): void {
    const record: TokenRecord = {
      timestamp: new Date().toISOString(),
      source,
      model,
      prompt_tokens: usage.prompt_tokens,
      completion_tokens: usage.completion_tokens,
      total_tokens: usage.total_tokens,
      cached_tokens: usage.cached_tokens,
    };

    try {
      const id = this.options.db.insertRecord(record);
      const today = new Date().toISOString().slice(0, 10);
      const dailyTotal = this.options.db.getDailyTotal(today);
      const thresholdExceeded =
        this.options.dailyTokenLimit > 0 &&
        dailyTotal >= this.options.dailyTokenLimit;

      const event: TokenRecordEvent = {
        record,
        id,
        dailyTotal,
        thresholdExceeded,
      };
      this.emit("token-recorded", event);

      if (thresholdExceeded) {
        this.emit("threshold-exceeded", event);
      }
    } catch {
      // database error, don't crash the proxy
    }
  }

  private sendError(
    res: http.ServerResponse,
    status: number,
    message: string
  ): void {
    if (res.headersSent) {
      res.end();
      return;
    }
    res.writeHead(status, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message, type: "proxy_error", code: status },
      })
    );
  }
}
