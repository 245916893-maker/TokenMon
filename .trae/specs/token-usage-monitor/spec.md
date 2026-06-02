# Token 用量监控工具 Spec

## Why
开发者同时使用多个 IDE 工具（Trae、VS Code、CodeBuddy、WorkBuddy 等）和 Agent 接入自定义模型 API（如阿里云百炼、火山引擎、硅基流动等 OpenAI 兼容 API）时，没有任何工具能统一展示跨工具的 token 用量信息。开发者无法直观了解每次对话消耗了多少 token、各工具累计花费多少费用，导致成本不透明、难以控制开支。

## What Changes
- 开发一个**独立的 Node.js 代理服务**（不依赖任何 IDE），拦截所有 IDE/Agent 与自定义模型 API 之间的 HTTP 请求/响应
- 从 API 响应中解析 `usage` 字段（`prompt_tokens`、`completion_tokens`、`total_tokens`），支持 OpenAI 兼容格式及流式（SSE）响应
- 提供**浏览器可访问的 Web 仪表盘**，展示跨工具的实时和历史 token 用量统计
- 提供 **CLI 命令行工具**（`tokenmon`），快速查询用量和费用
- 支持按模型、按日期、按来源工具维度的用量统计和费用估算
- 数据持久化存储，保留完整历史记录

## Impact
- Affected code: 新建 Node.js 项目（TypeScript）
- Affected systems: 独立运行的代理服务，不绑定任何 IDE
- 技术栈: TypeScript, Node.js HTTP Proxy, Express（Web 仪表盘 API）, SQLite（数据持久化）, Commander.js（CLI）

## ADDED Requirements

### Requirement: 独立 API 代理服务器
工具 SHALL 作为一个独立进程运行，在本地启动 HTTP 代理服务器。所有 IDE/Agent 将自定义模型的 Base URL 配置为代理地址，代理透传请求并捕获响应中的 token 用量数据。

#### Scenario: 非流式请求拦截
- **GIVEN** 用户在任意 IDE/Agent 中将自定义模型的 Base URL 配置为代理地址（如 `http://localhost:9527`）
- **WHEN** IDE/Agent 发送非流式 API 请求到代理
- **THEN** 代理将请求转发到真实 API 端点，解析响应中的 `usage` 字段，记录 token 用量（含来源标识），并将原始响应返回给调用方

#### Scenario: 流式（SSE）请求拦截
- **GIVEN** 用户正在使用流式对话模式
- **WHEN** API 返回 SSE 流式响应
- **THEN** 代理逐块转发 SSE 数据给调用方，在流结束时从最后一个 chunk 或累积数据中提取 `usage` 信息并记录

#### Scenario: 来源标识
- **GIVEN** 代理支持通过请求头 `X-TokenMon-Source` 或 URL 查询参数 `?_source=trae` 标识来源工具
- **WHEN** 请求携带来源标识
- **THEN** 代理记录该请求的来源工具名称，用于按工具维度统计
- **WHEN** 请求未携带来源标识
- **THEN** 代理将来源标记为 `unknown`

#### Scenario: 代理配置
- **WHEN** 用户首次使用工具
- **THEN** 通过配置文件（`~/.tokenmon/config.json`）或环境变量设置真实 API 的 Base URL 和代理端口
- **THEN** 代理启动后在终端输出代理地址，用户将其填入各 IDE/Agent 的自定义模型配置中

### Requirement: Web 用量仪表盘
工具 SHALL 提供一个可通过浏览器访问的 Web 仪表盘，展示详细的跨工具 token 用量统计和费用估算。

#### Scenario: 查看用量仪表盘
- **GIVEN** 代理服务正在运行
- **WHEN** 用户在浏览器中访问仪表盘地址（如 `http://localhost:9528`）
- **THEN** 页面展示以下信息：
  - 今日 token 用量总览（输入/输出/总计）
  - 本周 / 本月 token 用量趋势
  - 按模型分组的用量统计
  - 按来源工具分组的用量统计
  - 预估费用（基于可配置的单价）
  - 最近 N 次请求的详细记录（时间、来源工具、模型、输入 token、输出 token）

#### Scenario: 实时数据更新
- **WHEN** 新的 API 请求被代理捕获
- **THEN** 仪表盘页面通过 WebSocket 实时接收并更新数据，无需手动刷新

#### Scenario: 费用估算配置
- **WHEN** 用户在配置文件中设置各模型的 token 单价（元/千 token）
- **THEN** 仪表盘根据单价和用量自动计算预估费用

### Requirement: CLI 命令行工具
工具 SHALL 提供 CLI 命令行工具 `tokenmon`，方便在终端快速查询用量。

#### Scenario: 查看今日用量
- **WHEN** 用户执行 `tokenmon today`
- **THEN** 终端输出今日 token 用量摘要（输入/输出/总计、按模型分组、预估费用）

#### Scenario: 查看历史用量
- **WHEN** 用户执行 `tokenmon history --days 7`
- **THEN** 终端输出最近 7 天的每日用量统计

#### Scenario: 查看费用
- **WHEN** 用户执行 `tokenmon cost --month`
- **THEN** 终端输出本月按模型和按工具分组的费用估算

#### Scenario: 查看服务状态
- **WHEN** 用户执行 `tokenmon status`
- **THEN** 终端输出代理服务运行状态、监听端口、已记录的请求总数

### Requirement: 数据持久化
工具 SHALL 将 token 用量数据持久化存储到本地 SQLite 数据库，支持高效查询和跨会话历史保留。

#### Scenario: 数据持久化存储
- **WHEN** 每次 API 请求完成并记录 token 用量
- **THEN** 数据写入本地 SQLite 数据库（存储在 `~/.tokenmon/data.db`）

#### Scenario: 历史数据查询
- **WHEN** 用户通过 Web 仪表盘或 CLI 查询历史数据
- **THEN** 从 SQLite 数据库中查询并返回统计信息

### Requirement: 用量提醒
工具 SHALL 在 token 用量达到用户设定的阈值时发出提醒。

#### Scenario: 阈值提醒
- **GIVEN** 用户在配置文件中设置了每日 token 用量上限（如 100 万 token）
- **WHEN** 当日累计 token 用量达到或超过阈值
- **THEN** 在 Web 仪表盘显示醒目警告，CLI 查询时输出提醒信息

## MODIFIED Requirements
（无，这是全新功能）

## REMOVED Requirements
（无）
