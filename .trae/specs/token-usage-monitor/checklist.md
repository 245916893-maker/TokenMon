# Checklist

## 项目初始化
- [x] Node.js 项目结构完整（package.json、tsconfig.json、目录结构存在且配置正确）
- [x] 核心依赖已安装（express、better-sqlite3、commander、ws、chalk）
- [x] 项目可通过 `npm run build` 成功编译

## 配置管理
- [x] 配置文件 `~/.tokenmon/config.json` 不存在时自动生成模板配置
- [x] 配置文件存在时正确加载所有配置项
- [x] 环境变量可覆盖配置文件中的值
- [x] 配置文件变更后自动热更新

## 数据持久化（SQLite）
- [x] SQLite 数据库在 `~/.tokenmon/data.db` 正确初始化，表结构完整
- [x] `insertRecord` 正确写入 token 用量记录
- [x] `getDailyStats` 返回指定日期的正确聚合数据
- [x] `getWeeklyStats` / `getMonthlyStats` 返回正确的时间范围统计
- [x] `getStatsByModel` 返回按模型分组的正确数据
- [x] `getStatsBySource` 返回按来源工具分组的正确数据
- [x] `getCostEstimate` 根据配置的单价正确计算费用
- [x] `getRecentRecords` 返回最近 N 条记录

## API 代理服务器
- [x] 代理服务器启动后监听配置的端口（默认 9527）
- [x] 非流式请求正确转发到目标 API，响应原样返回
- [x] 非流式响应中的 `usage` 字段被正确解析并记录到数据库
- [x] 流式（SSE）请求逐块转发，不阻塞不延迟
- [x] 流式响应结束时 token 数据被正确提取并记录
- [x] 来源标识（`X-TokenMon-Source` 头或 `?_source=xxx` 参数）被正确解析和记录
- [x] 未携带来源标识时记录为 `unknown`
- [x] 请求体中的 `model` 字段被正确提取
- [x] 代理错误（目标不可达、超时等）返回合理错误响应，不崩溃
- [x] 每次记录 token 后通过 WebSocket 推送更新事件

## Web 仪表盘
- [x] Web 服务启动后可通过浏览器访问（默认端口 9528）
- [x] REST API 各端点返回正确数据（today、weekly、monthly、by-model、by-source、recent）
- [x] 仪表盘页面正确展示今日用量卡片（输入/输出/总计）
- [x] 仪表盘正确展示周/月用量趋势图
- [x] 仪表盘正确展示按模型分组的用量统计
- [x] 仪表盘正确展示按来源工具分组的用量统计
- [x] 仪表盘正确展示预估费用
- [x] 仪表盘正确展示最近请求历史表格
- [x] WebSocket 连接正常，新数据产生时页面自动更新
- [x] 超阈值时仪表盘显示醒目警告

## CLI 命令行工具
- [x] `tokenmon start` 正确启动代理服务器和 Web 仪表盘
- [x] `tokenmon today` 正确输出今日用量摘要（输入/输出/总计、按模型分组、预估费用）
- [x] `tokenmon history --days N` 正确输出最近 N 天每日用量
- [x] `tokenmon cost --month` 正确输出本月按模型和按工具分组的费用估算
- [x] `tokenmon status` 正确输出代理服务运行状态
- [x] `tokenmon config` 可查看和修改配置
- [x] 超阈值时 CLI 输出包含提醒信息

## 用量阈值提醒
- [x] 当日 token 累计达到 `dailyTokenLimit` 时触发提醒
- [x] 超阈值后 WebSocket 推送警告事件
- [x] 超阈值后 Web 仪表盘显示醒目警告
- [x] 超阈值后 CLI 查询输出包含提醒信息

## 集成与打包
- [x] 代理服务器单元测试通过（非流式 + 流式 + 来源标识场景）
- [x] 数据库层单元测试通过（写入、聚合查询、费用计算）
- [x] 端到端验证通过——curl 模拟请求，token 数据正确捕获和查询
- [x] Web 仪表盘端到端验证通过——浏览器访问确认展示和实时更新正常
- [x] CLI 各命令端到端验证通过
- [x] 可通过 `npm pack` 打包并通过 `npm install -g` 全局安装
