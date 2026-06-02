# TokenMon - LLM Token Usage Monitor

**[English](#english) | [中文](#中文)**

---

## English

> A unified LLM API token usage monitoring tool across IDEs and Agents. Intercepts all AI coding tool API requests through a local proxy to track token consumption and costs in real-time.

### Why TokenMon?

When you use multiple AI coding tools like Trae, VS Code, CodeBuddy, WorkBuddy, etc., and connect to custom model APIs (Alibaba Cloud Bailian, Volcano Engine, SiliconFlow, etc.), no single tool can display cross-tool token usage. TokenMon solves this with an independent local proxy service:

```
Trae ──────────┐
VS Code ───────┤
CodeBuddy ─────┼──→ localhost:9527 (TokenMon Proxy) ──→ Real API
WorkBuddy ─────┤         │
Other Agents ──┘         ├──→ Web Dashboard (localhost:9528)
                         └──→ SQLite Database (~/.tokenmon/data.db)
```

### Features

- **Cross-Tool Monitoring**: Unified tracking across all IDEs and AI agents
- **Real-time Dashboard**: Web-based dashboard with charts and live updates
- **CLI Tools**: Quick terminal commands for usage queries
- **Multi-API Support**: OpenAI, Anthropic, Alibaba Cloud, DeepSeek, and more
- **Cost Estimation**: Configurable pricing per model
- **Threshold Alerts**: Daily token limit warnings
- **Source Tracking**: Identify which tool generated each request

### Quick Start

#### 1. Install and Build

```bash
npm install
npm run build
```

#### 2. Configure Target API

Set `targetBaseUrl` to your actual API endpoint:

```bash
# Alibaba Cloud Bailian
node dist/cli/index.js config set targetBaseUrl https://dashscope.aliyuncs.com/compatible-mode/v1

# Volcano Engine
node dist/cli/index.js config set targetBaseUrl https://ark.cn-beijing.volces.com/api/v3

# SiliconFlow
node dist/cli/index.js config set targetBaseUrl https://api.siliconflow.cn/v1

# DeepSeek
node dist/cli/index.js config set targetBaseUrl https://api.deepseek.com/v1

# OpenAI
node dist/cli/index.js config set targetBaseUrl https://api.openai.com/v1

# Anthropic
node dist/cli/index.js config set targetBaseUrl https://api.anthropic.com/v1
```

#### 3. Start Services

```bash
node dist/cli/index.js start
```

Output:
```
TokenMon - Starting services...

✓ Proxy server listening on port 9527
✓ Dashboard available at http://localhost:9528
```

#### 4. Configure IDE/Agent Proxy

Change your AI coding tool's custom model Base URL to the proxy address:

| Tool | Configuration |
|------|---------------|
| **Trae** | Settings → Custom Model → Base URL: `http://localhost:9527` |
| **VS Code (Copilot, etc.)** | Plugin settings → API URL: `http://localhost:9527` |
| **CodeBuddy** | Model config → Base URL: `http://localhost:9527` |
| **WorkBuddy** | Agent config → API endpoint: `http://localhost:9527` |

**Add Source Identifier (Recommended)**

To distinguish usage from different tools, add `?_source=` parameter:

```
http://localhost:9527?_source=trae
http://localhost:9527?_source=vscode
http://localhost:9527?_source=codebuddy
http://localhost:9527?_source=workbuddy
```

Or use the request header `X-TokenMon-Source: trae`.

#### 5. View Dashboard

Open **http://localhost:9528** in your browser to see:

- Today's token usage overview (input/output/total)
- Weekly trend chart (input vs output stacked bar chart)
- Model distribution (donut chart)
- Source tool distribution (horizontal bar chart)
- Cost estimation by model
- Recent request history table
- WebSocket real-time updates

### CLI Commands

#### `tokenmon start`

Start proxy server and web dashboard.

```bash
node dist/cli/index.js start
```

#### `tokenmon today`

View today's token usage summary.

```bash
node dist/cli/index.js today
```

Example output:
```
📊 Today's Token Usage (2026-06-02)

  Input:  12,500   Output: 8,300   Total: 20,800   Requests: 15
  Estimated Cost: $0.0234

  By Model:
----------------------------------------------
Model        Input   Output  Total   Requests
----------------------------------------------
qwen-max     8,200   5,100   13,300  10
deepseek-v3  4,300   3,200   7,500   5
----------------------------------------------
```

#### `tokenmon history`

View historical daily usage.

```bash
# Last 7 days (default)
node dist/cli/index.js history

# Last 30 days
node dist/cli/index.js history --days 30
```

#### `tokenmon cost`

View cost estimation.

```bash
# Current month cost
node dist/cli/index.js cost --month

# Last 7 days cost
node dist/cli/index.js cost --days 7

# Custom date range
node dist/cli/index.js cost --start 2026-05-01 --end 2026-05-31
```

#### `tokenmon status`

Check proxy service status.

```bash
node dist/cli/index.js status
```

Example output:
```
🔧 TokenMon Status

  Proxy:     ● Running (port 9527, 2ms)
  Dashboard: ● Running (port 9528, 3ms)

  Configuration:
    Target API:    https://dashscope.aliyuncs.com/compatible-mode/v1
    Config file:   C:\Users\xxx\.tokenmon\config.json

  Data:
    Today's tokens: 20,800 (15 requests)
    Total records:  156
```

#### `tokenmon config`

View or modify configuration.

```bash
# View current config
node dist/cli/index.js config show

# Modify config
node dist/cli/index.js config set proxyPort 8080
node dist/cli/index.js config set targetBaseUrl https://api.deepseek.com/v1
node dist/cli/index.js config set dailyTokenLimit 1000000

# Set model pricing (per 1K tokens)
node dist/cli/index.js config set-price qwen-max 0.02 0.06
node dist/cli/index.js config set-price deepseek-v3 0.001 0.002
```

### Configuration

Config file location: `~/.tokenmon/config.json` (auto-generated on first run):

```json
{
  "proxyPort": 9527,
  "dashboardPort": 9528,
  "targetBaseUrl": "https://api.openai.com/v1",
  "modelPricing": {
    "gpt-4o": { "inputPrice": 0.005, "outputPrice": 0.015 },
    "gpt-4o-mini": { "inputPrice": 0.00015, "outputPrice": 0.0006 },
    "gpt-3.5-turbo": { "inputPrice": 0.0005, "outputPrice": 0.0015 }
  },
  "dailyTokenLimit": 0
}
```

#### Configuration Options

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `proxyPort` | number | 9527 | Proxy server listening port |
| `dashboardPort` | number | 9528 | Web dashboard listening port |
| `targetBaseUrl` | string | `https://api.openai.com/v1` | Real API Base URL |
| `modelPricing` | object | Built-in GPT pricing | Token price per model (per 1K tokens) |
| `dailyTokenLimit` | number | 0 (unlimited) | Daily token limit, triggers alert when exceeded |

#### Environment Variables

The following environment variables can override config file values (higher priority):

| Environment Variable | Config Option |
|---------------------|---------------|
| `TOKENMON_PROXY_PORT` | proxyPort |
| `TOKENMON_DASHBOARD_PORT` | dashboardPort |
| `TOKENMON_TARGET_URL` | targetBaseUrl |
| `TOKENMON_DAILY_TOKEN_LIMIT` | dailyTokenLimit |

### Data Storage

- Database file: `~/.tokenmon/data.db` (SQLite, WAL mode)
- Each record contains: timestamp, source tool, model name, input tokens, output tokens, total tokens, cached tokens
- Supports multi-dimensional aggregation by date, model, and source tool

### Threshold Alerts

When daily token limit is set, exceeding it will:

1. **Web Dashboard**: Display red warning banner at the top
2. **CLI Queries**: Include red warning message in output
3. **WebSocket Push**: Real-time notification to frontend

```bash
# Set daily limit to 1 million tokens
node dist/cli/index.js config set dailyTokenLimit 1000000
```

### Project Structure

```
token-monitor/
├── src/
│   ├── config/index.ts          # Config management (file + env + hot reload)
│   ├── storage/database.ts      # SQLite data layer (WAL mode, indexed)
│   ├── proxy/server.ts          # HTTP proxy server (non-stream + SSE stream)
│   ├── web/server.ts            # Express web server + REST API + WebSocket
│   ├── web/public/index.html    # Dark theme dashboard (Chart.js charts)
│   ├── cli/index.ts             # CLI tool (7 subcommands)
│   ├── storage/database.test.ts # Database unit tests
│   ├── proxy/server.test.ts     # Proxy server unit tests
│   └── e2e.test.ts              # End-to-end integration tests
├── package.json
├── tsconfig.json
└── README.md
```

### Development

```bash
# Install dependencies
npm install

# Build
npm run build

# Run tests (39 test cases)
npm test

# Development mode
npm run dev
```

### FAQ

**Q: IDE cannot connect after starting proxy?**

Make sure the Base URL in your IDE is set to `http://localhost:9527` and the proxy service is running (check with `tokenmon status`).

**Q: Token usage inaccurate for streaming conversations?**

Some APIs don't return the `usage` field in the last chunk during streaming. Add `stream_options: { include_usage: true }` to your request (supported by OpenAI-compatible APIs).

**Q: How to distinguish usage from different IDEs?**

Add source identifier in each IDE's Base URL config:
- `http://localhost:9527?_source=trae`
- `http://localhost:9527?_source=vscode`

**Q: How to change API address?**

```bash
node dist/cli/index.js config set targetBaseUrl https://new-api-address/v1
```

No restart needed, proxy service will automatically use the new address (hot reload).

**Q: How to install globally?**

```bash
npm pack
npm install -g token-monitor-1.0.0.tgz

# Then use directly
tokenmon start
tokenmon today
tokenmon status
```

---

## 中文

> 跨 IDE / Agent 的 LLM API Token 用量统一监控工具。通过本地代理拦截所有 AI 编程工具的 API 请求，实时统计 Token 消耗和费用。

### 为什么需要 TokenMon？

当你同时使用 Trae、VS Code、CodeBuddy、WorkBuddy 等多个 AI 编程工具，并接入阿里云百炼、火山引擎、硅基流动等自定义模型 API 时，没有任何一个工具能统一展示跨工具的 Token 用量。TokenMon 通过一个独立的本地代理服务解决这个问题：

```
Trae ──────────┐
VS Code ───────┤
CodeBuddy ─────┼──→ localhost:9527 (TokenMon 代理) ──→ 真实 API
WorkBuddy ─────┤         │
其他 Agent ────┘         ├──→ Web 仪表盘 (localhost:9528)
                         └──→ SQLite 数据库 (~/.tokenmon/data.db)
```

### 功能特性

- **跨工具监控**：统一追踪所有 IDE 和 AI Agent 的用量
- **实时仪表盘**：基于 Web 的仪表盘，包含图表和实时更新
- **CLI 工具**：快速终端命令查询用量
- **多 API 支持**：OpenAI、Anthropic、阿里云、DeepSeek 等
- **费用估算**：可配置每个模型的定价
- **阈值提醒**：每日 Token 上限警告
- **来源追踪**：识别每个请求来自哪个工具

### 快速开始

#### 1. 安装依赖并构建

```bash
npm install
npm run build
```

#### 2. 配置目标 API

将 `targetBaseUrl` 设置为你实际使用的 API 地址：

```bash
# 阿里云百炼
node dist/cli/index.js config set targetBaseUrl https://dashscope.aliyuncs.com/compatible-mode/v1

# 火山引擎
node dist/cli/index.js config set targetBaseUrl https://ark.cn-beijing.volces.com/api/v3

# 硅基流动
node dist/cli/index.js config set targetBaseUrl https://api.siliconflow.cn/v1

# DeepSeek
node dist/cli/index.js config set targetBaseUrl https://api.deepseek.com/v1

# OpenAI
node dist/cli/index.js config set targetBaseUrl https://api.openai.com/v1

# Anthropic
node dist/cli/index.js config set targetBaseUrl https://api.anthropic.com/v1
```

#### 3. 启动服务

```bash
node dist/cli/index.js start
```

输出：
```
TokenMon - Starting services...

✓ Proxy server listening on port 9527
✓ Dashboard available at http://localhost:9528
```

#### 4. 在各 IDE/Agent 中配置代理地址

将你的 AI 编程工具的自定义模型 Base URL 改为代理地址：

| 工具 | 配置方式 |
|------|---------|
| **Trae** | 设置 → 自定义模型 → Base URL 填 `http://localhost:9527` |
| **VS Code (Copilot 等)** | 对应插件设置中修改 API 地址为 `http://localhost:9527` |
| **CodeBuddy** | 模型配置中修改 Base URL |
| **WorkBuddy** | Agent 配置中修改 API 端点 |

**添加来源标识（推荐）**

为了区分不同工具的用量，可以在 URL 后添加 `?_source=` 参数：

```
http://localhost:9527?_source=trae
http://localhost:9527?_source=vscode
http://localhost:9527?_source=codebuddy
http://localhost:9527?_source=workbuddy
```

也可以通过请求头 `X-TokenMon-Source: trae` 标识来源。

#### 5. 查看仪表盘

浏览器打开 **http://localhost:9528**，即可查看：

- 今日 Token 用量总览（输入/输出/总计）
- 周趋势图（输入 vs 输出堆叠柱状图）
- 模型分布（环形图）
- 来源工具分布（水平柱状图）
- 按模型费用估算
- 最近请求记录表格
- WebSocket 实时推送更新

### CLI 命令参考

#### `tokenmon start`

启动代理服务器和 Web 仪表盘。

```bash
node dist/cli/index.js start
```

#### `tokenmon today`

查看今日 Token 用量摘要。

```bash
node dist/cli/index.js today
```

输出示例：
```
📊 Today's Token Usage (2026-06-02)

  Input:  12,500   Output: 8,300   Total: 20,800   Requests: 15
  Estimated Cost: $0.0234

  By Model:
----------------------------------------------
Model        Input   Output  Total   Requests
----------------------------------------------
qwen-max     8,200   5,100   13,300  10
deepseek-v3  4,300   3,200   7,500   5
----------------------------------------------
```

#### `tokenmon history`

查看历史每日用量。

```bash
# 最近 7 天（默认）
node dist/cli/index.js history

# 最近 30 天
node dist/cli/index.js history --days 30
```

#### `tokenmon cost`

查看费用估算。

```bash
# 本月费用
node dist/cli/index.js cost --month

# 最近 7 天费用
node dist/cli/index.js cost --days 7

# 指定日期范围
node dist/cli/index.js cost --start 2026-05-01 --end 2026-05-31
```

#### `tokenmon status`

查看代理服务运行状态。

```bash
node dist/cli/index.js status
```

输出示例：
```
🔧 TokenMon Status

  Proxy:     ● Running (port 9527, 2ms)
  Dashboard: ● Running (port 9528, 3ms)

  Configuration:
    Target API:    https://dashscope.aliyuncs.com/compatible-mode/v1
    Config file:   C:\Users\xxx\.tokenmon\config.json

  Data:
    Today's tokens: 20,800 (15 requests)
    Total records:  156
```

#### `tokenmon config`

查看或修改配置。

```bash
# 查看当前配置
node dist/cli/index.js config show

# 修改配置项
node dist/cli/index.js config set proxyPort 8080
node dist/cli/index.js config set targetBaseUrl https://api.deepseek.com/v1
node dist/cli/index.js config set dailyTokenLimit 1000000

# 设置模型定价（元/千 token）
node dist/cli/index.js config set-price qwen-max 0.02 0.06
node dist/cli/index.js config set-price deepseek-v3 0.001 0.002
```

### 配置文件

配置文件位于 `~/.tokenmon/config.json`，首次运行时自动生成：

```json
{
  "proxyPort": 9527,
  "dashboardPort": 9528,
  "targetBaseUrl": "https://api.openai.com/v1",
  "modelPricing": {
    "gpt-4o": { "inputPrice": 0.005, "outputPrice": 0.015 },
    "gpt-4o-mini": { "inputPrice": 0.00015, "outputPrice": 0.0006 },
    "gpt-3.5-turbo": { "inputPrice": 0.0005, "outputPrice": 0.0015 }
  },
  "dailyTokenLimit": 0
}
```

#### 配置项说明

| 配置项 | 类型 | 默认值 | 说明 |
|--------|------|--------|------|
| `proxyPort` | number | 9527 | 代理服务器监听端口 |
| `dashboardPort` | number | 9528 | Web 仪表盘监听端口 |
| `targetBaseUrl` | string | `https://api.openai.com/v1` | 真实 API 的 Base URL |
| `modelPricing` | object | 内置 GPT 系列定价 | 各模型的 Token 单价（元/千 token） |
| `dailyTokenLimit` | number | 0（不限制） | 每日 Token 用量上限，超过时触发提醒 |

#### 环境变量覆盖

以下环境变量可覆盖配置文件中的值（优先级更高）：

| 环境变量 | 对应配置项 |
|----------|-----------|
| `TOKENMON_PROXY_PORT` | proxyPort |
| `TOKENMON_DASHBOARD_PORT` | dashboardPort |
| `TOKENMON_TARGET_URL` | targetBaseUrl |
| `TOKENMON_DAILY_TOKEN_LIMIT` | dailyTokenLimit |

### 数据存储

- 数据库文件：`~/.tokenmon/data.db`（SQLite，WAL 模式）
- 每条记录包含：时间戳、来源工具、模型名、输入 Token、输出 Token、总 Token、缓存 Token
- 支持按日期、模型、来源工具的多维度聚合查询

### 用量阈值提醒

设置每日 Token 上限后，超限时会：

1. **Web 仪表盘**：顶部显示红色警告横幅
2. **CLI 查询**：输出中附加红色警告信息
3. **WebSocket 推送**：实时通知前端

```bash
# 设置每日上限为 100 万 Token
node dist/cli/index.js config set dailyTokenLimit 1000000
```

### 项目结构

```
token-monitor/
├── src/
│   ├── config/index.ts          # 配置管理（文件 + 环境变量 + 热更新）
│   ├── storage/database.ts      # SQLite 数据层（WAL 模式，索引优化）
│   ├── proxy/server.ts          # HTTP 代理服务器（非流式 + SSE 流式拦截）
│   ├── web/server.ts            # Express Web 服务 + REST API + WebSocket
│   ├── web/public/index.html    # 深色主题仪表盘（Chart.js 图表）
│   ├── cli/index.ts             # CLI 命令行工具（7 个子命令）
│   ├── storage/database.test.ts # 数据库单元测试
│   ├── proxy/server.test.ts     # 代理服务器单元测试
│   └── e2e.test.ts              # 端到端集成测试
├── package.json
├── tsconfig.json
└── README.md
```

### 开发

```bash
# 安装依赖
npm install

# 构建
npm run build

# 运行测试（39 个测试用例）
npm test

# 开发模式运行
npm run dev
```

### 常见问题

**Q: 代理启动后 IDE 无法连接？**

确认 IDE 中的 Base URL 已改为 `http://localhost:9527`，且代理服务正在运行（`tokenmon status` 可查看）。

**Q: 流式对话的 Token 用量不准确？**

部分 API 在流式模式下不在最后一个 chunk 中返回 `usage` 字段。建议在请求中添加 `stream_options: { include_usage: true }`（OpenAI 兼容 API 通用支持）。

**Q: 如何区分不同 IDE 的用量？**

在各 IDE 的 Base URL 配置中添加来源标识：
- `http://localhost:9527?_source=trae`
- `http://localhost:9527?_source=vscode`

**Q: 如何更换 API 地址？**

```bash
node dist/cli/index.js config set targetBaseUrl https://新的API地址/v1
```

修改后无需重启，代理服务会自动使用新地址（配置热更新）。

**Q: 如何全局安装？**

```bash
npm pack
npm install -g token-monitor-1.0.0.tgz

# 之后可直接使用
tokenmon start
tokenmon today
tokenmon status
```

---

## License

ISC
