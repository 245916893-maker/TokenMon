# Tasks

## Task 1: 初始化 Node.js 项目
创建 TypeScript Node.js 项目骨架，配置构建、依赖和目录结构。
- [x] SubTask 1.1: 创建 `package.json`，声明项目元信息、`bin`（CLI 入口）、`scripts`（build、start、dev、test）
- [x] SubTask 1.2: 创建 `tsconfig.json`，配置 TypeScript 编译选项（target ES2020、outDir dist）
- [x] SubTask 1.3: 创建项目目录结构：`src/proxy/`、`src/storage/`、`src/web/`、`src/cli/`、`src/config/`
- [x] SubTask 1.4: 安装核心依赖：`express`、`better-sqlite3`、`commander`、`ws`（WebSocket）、`chalk`（终端着色）
- [x] SubTask 1.5: 创建 `.gitignore`

## Task 2: 实现配置管理模块
创建统一的配置管理，支持配置文件、环境变量和默认值。
- [x] SubTask 2.1: 创建 `src/config/index.ts`，定义配置数据结构（`proxyPort`、`dashboardPort`、`targetBaseUrl`、`modelPricing`、`dailyTokenLimit`）
- [x] SubTask 2.2: 实现配置文件加载——从 `~/.tokenmon/config.json` 读取，不存在时使用默认值并自动生成模板配置
- [x] SubTask 2.3: 实现环境变量覆盖——`TOKENMON_PROXY_PORT`、`TOKENMON_TARGET_URL` 等
- [x] SubTask 2.4: 实现配置热更新——监听配置文件变更，自动重新加载

## Task 3: 实现数据持久化层（SQLite）
创建 SQLite 数据库层，负责 token 用量数据的存储和查询。
- [x] SubTask 3.1: 创建 `src/storage/database.ts`，初始化 SQLite 连接，建表（`token_records`: id, timestamp, source, model, prompt_tokens, completion_tokens, total_tokens）
- [x] SubTask 3.2: 实现数据写入方法——`insertRecord(record)`
- [x] SubTask 3.3: 实现聚合查询方法——`getDailyStats(date)`、`getWeeklyStats()`、`getMonthlyStats()`、`getStatsByModel()`、`getStatsBySource()`
- [x] SubTask 3.4: 实现费用计算——`getCostEstimate(startDate, endDate, pricing)` 根据配置的单价计算预估费用
- [x] SubTask 3.5: 实现最近请求查询——`getRecentRecords(limit)`

## Task 4: 实现 API 代理服务器
创建独立运行的 HTTP 代理服务器，拦截和转发请求，捕获 token 用量。
- [x] SubTask 4.1: 创建 `src/proxy/server.ts`，实现 HTTP 代理服务器，监听可配置端口（默认 9527）
- [x] SubTask 4.2: 实现请求转发逻辑——将收到的请求（headers、body）原样转发到目标 API URL
- [x] SubTask 4.3: 实现来源标识解析——从请求头 `X-TokenMon-Source` 或 URL 查询参数 `?_source=xxx` 提取来源工具名
- [x] SubTask 4.4: 实现非流式响应拦截——缓冲完整响应，解析 JSON 中的 `usage` 字段，记录 token 数据后返回原始响应
- [x] SubTask 4.5: 实现流式（SSE）响应拦截——逐块转发 `data:` 事件，在流结束时（`[DONE]` 或最后一个含 `usage` 的 chunk）提取 token 数据
- [x] SubTask 4.6: 实现请求体中模型名称提取——从请求 body 的 `model` 字段获取模型名
- [x] SubTask 4.7: 处理代理服务器的错误场景（目标 API 不可达、超时、JSON 解析失败等），确保返回合理错误响应
- [x] SubTask 4.8: 集成 WebSocket 通知——每次记录 token 数据后，通过 WebSocket 向仪表盘推送更新事件

## Task 5: 实现 Web 仪表盘
创建可通过浏览器访问的 Web 仪表盘，展示用量统计和费用估算。
- [x] SubTask 5.1: 创建 `src/web/server.ts`，使用 Express 提供静态文件服务和 REST API
- [x] SubTask 5.2: 实现 REST API 端点——`GET /api/stats/today`、`GET /api/stats/weekly`、`GET /api/stats/monthly`、`GET /api/stats/by-model`、`GET /api/stats/by-source`、`GET /api/records/recent`
- [x] SubTask 5.3: 创建 `src/web/public/index.html`，设计仪表盘页面（今日用量卡片、周/月趋势图、模型分组饼图、来源工具分组、请求历史表格）
- [x] SubTask 5.4: 实现前端 JavaScript——调用 REST API 获取数据并渲染图表（使用 Chart.js 或轻量图表库）
- [x] SubTask 5.5: 实现 WebSocket 实时更新——前端连接 WebSocket，接收新数据推送并自动刷新页面
- [x] SubTask 5.6: 实现费用估算展示——根据配置的单价显示预估费用

## Task 6: 实现 CLI 命令行工具
创建 `tokenmon` CLI 工具，支持在终端快速查询用量。
- [x] SubTask 6.1: 创建 `src/cli/index.ts`，使用 Commander.js 定义命令结构
- [x] SubTask 6.2: 实现 `tokenmon start` 命令——启动代理服务器和 Web 仪表盘
- [x] SubTask 6.3: 实现 `tokenmon today` 命令——查询并格式化输出今日用量摘要
- [x] SubTask 6.4: 实现 `tokenmon history --days N` 命令——查询并格式化输出最近 N 天每日用量
- [x] SubTask 6.5: 实现 `tokenmon cost --month` 命令——查询并输出本月费用估算
- [x] SubTask 6.6: 实现 `tokenmon status` 命令——检查代理服务运行状态并输出信息
- [x] SubTask 6.7: 实现 `tokenmon config` 命令——查看和修改配置（如 `tokenmon config set targetUrl https://...`）

## Task 7: 实现用量阈值提醒
在 token 用量达到设定阈值时发出提醒。
- [x] SubTask 7.1: 在代理服务器中集成阈值检查——每次记录 token 后检查当日累计是否超过 `dailyTokenLimit`
- [x] SubTask 7.2: 超阈值时通过 WebSocket 向仪表盘推送警告事件，前端显示醒目警告
- [x] SubTask 7.3: CLI 查询时若已超阈值，在输出中附加提醒信息

## Task 8: 集成测试与打包
验证各模块协同工作，确保代理、Web、CLI 功能完整可用。
- [x] SubTask 8.1: 编写代理服务器的单元测试（非流式 + 流式 + 来源标识场景）
- [x] SubTask 8.2: 编写数据库层的单元测试（写入、聚合查询、费用计算）
- [x] SubTask 8.3: 端到端验证——启动代理服务，用 curl 模拟 API 请求，确认 token 数据正确捕获
- [ ] SubTask 8.4: 验证 Web 仪表盘——浏览器访问确认数据展示和实时更新正常
- [ ] SubTask 8.5: 验证 CLI 命令——逐一执行各子命令确认输出正确
- [ ] SubTask 8.6: 配置 `npm pack` 打包，确保可通过 `npm install -g` 全局安装

# Task Dependencies
- Task 2 依赖 Task 1（需要项目骨架和配置模块）
- Task 3 依赖 Task 1（需要项目骨架）
- Task 4 依赖 Task 2 + Task 3（需要配置和数据库层）
- Task 5 依赖 Task 3 + Task 4（需要数据库查询和 WebSocket 推送）
- Task 6 依赖 Task 3（需要数据库查询）
- Task 7 依赖 Task 4 + Task 3（需要代理服务器和数据库）
- Task 8 依赖 Task 4 + Task 5 + Task 6 + Task 7（全部模块完成后集成测试）
- Task 2 和 Task 3 可并行开发
- Task 5 和 Task 6 可并行开发（在依赖满足后）
