import * as fs from "fs";
import * as path from "path";
import * as os from "os";
import { EventEmitter } from "events";

export interface ModelPricing {
  [model: string]: {
    inputPrice: number;
    outputPrice: number;
  };
}

export interface TokenMonConfig {
  proxyPort: number;
  dashboardPort: number;
  targetBaseUrl: string;
  modelPricing: ModelPricing;
  dailyTokenLimit: number;
}

const CONFIG_DIR = path.join(os.homedir(), ".tokenmon");
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");

const DEFAULT_CONFIG: TokenMonConfig = {
  proxyPort: 9527,
  dashboardPort: 9528,
  targetBaseUrl: "https://api.openai.com/v1",
  modelPricing: {
    "gpt-4o": { inputPrice: 0.005, outputPrice: 0.015 },
    "gpt-4o-mini": { inputPrice: 0.00015, outputPrice: 0.0006 },
    "gpt-3.5-turbo": { inputPrice: 0.0005, outputPrice: 0.0015 },
  },
  dailyTokenLimit: 0,
};

const ENV_MAP: Record<string, keyof TokenMonConfig> = {
  TOKENMON_PROXY_PORT: "proxyPort",
  TOKENMON_DASHBOARD_PORT: "dashboardPort",
  TOKENMON_TARGET_URL: "targetBaseUrl",
  TOKENMON_DAILY_TOKEN_LIMIT: "dailyTokenLimit",
};

const NUMBER_KEYS: (keyof TokenMonConfig)[] = [
  "proxyPort",
  "dashboardPort",
  "dailyTokenLimit",
];

class ConfigManager extends EventEmitter {
  private config: TokenMonConfig;
  private watcher: fs.FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    super();
    this.config = this.load();
    this.startWatching();
  }

  get(): TokenMonConfig {
    return { ...this.config };
  }

  getConfigPath(): string {
    return CONFIG_FILE;
  }

  reload(): void {
    const newConfig = this.load();
    this.config = newConfig;
    this.emit("change", this.get());
  }

  stopWatching(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.watcher) {
      this.watcher.close();
      this.watcher = null;
    }
  }

  private load(): TokenMonConfig {
    const fileConfig = this.loadFromFile();
    const merged = { ...DEFAULT_CONFIG, ...fileConfig };
    return this.applyEnvOverrides(merged);
  }

  private loadFromFile(): Partial<TokenMonConfig> {
    if (!fs.existsSync(CONFIG_FILE)) {
      this.writeTemplateConfig();
      return {};
    }

    try {
      const raw = fs.readFileSync(CONFIG_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      return this.validate(parsed);
    } catch {
      return {};
    }
  }

  private validate(raw: Record<string, unknown>): Partial<TokenMonConfig> {
    const result: Partial<TokenMonConfig> = {};

    if (typeof raw.proxyPort === "number" && raw.proxyPort > 0 && raw.proxyPort <= 65535) {
      result.proxyPort = raw.proxyPort;
    }
    if (typeof raw.dashboardPort === "number" && raw.dashboardPort > 0 && raw.dashboardPort <= 65535) {
      result.dashboardPort = raw.dashboardPort;
    }
    if (typeof raw.targetBaseUrl === "string" && raw.targetBaseUrl.length > 0) {
      result.targetBaseUrl = raw.targetBaseUrl;
    }
    if (typeof raw.dailyTokenLimit === "number" && raw.dailyTokenLimit >= 0) {
      result.dailyTokenLimit = raw.dailyTokenLimit;
    }
    if (raw.modelPricing && typeof raw.modelPricing === "object") {
      const pricing: ModelPricing = {};
      for (const [model, price] of Object.entries(raw.modelPricing as Record<string, unknown>)) {
        if (
          price &&
          typeof price === "object" &&
          typeof (price as Record<string, unknown>).inputPrice === "number" &&
          typeof (price as Record<string, unknown>).outputPrice === "number"
        ) {
          pricing[model] = {
            inputPrice: (price as Record<string, number>).inputPrice,
            outputPrice: (price as Record<string, number>).outputPrice,
          };
        }
      }
      result.modelPricing = pricing;
    }

    return result;
  }

  private applyEnvOverrides(config: TokenMonConfig): TokenMonConfig {
    const result = { ...config };

    for (const [envKey, configKey] of Object.entries(ENV_MAP)) {
      const envValue = process.env[envKey];
      if (envValue === undefined) continue;

      if (NUMBER_KEYS.includes(configKey)) {
        const num = parseInt(envValue, 10);
        if (!isNaN(num)) {
          (result as Record<string, unknown>)[configKey] = num;
        }
      } else {
        (result as Record<string, unknown>)[configKey] = envValue;
      }
    }

    return result;
  }

  private writeTemplateConfig(): void {
    try {
      if (!fs.existsSync(CONFIG_DIR)) {
        fs.mkdirSync(CONFIG_DIR, { recursive: true });
      }
      fs.writeFileSync(
        CONFIG_FILE,
        JSON.stringify(DEFAULT_CONFIG, null, 2),
        "utf-8"
      );
    } catch {
      // ignore write errors on first run
    }
  }

  private startWatching(): void {
    try {
      if (!fs.existsSync(CONFIG_FILE)) return;

      this.watcher = fs.watch(CONFIG_FILE, () => {
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
          this.reload();
        }, 300);
      });

      this.watcher.on("error", () => {
        this.watcher = null;
      });
    } catch {
      // ignore watch errors
    }
  }
}

let instance: ConfigManager | null = null;

export function getConfigManager(): ConfigManager {
  if (!instance) {
    instance = new ConfigManager();
  }
  return instance;
}

export function getConfig(): TokenMonConfig {
  return getConfigManager().get();
}
