# Usage (`agy-usage-stats`)

轻量的 Antigravity **用量概览 + 状态栏进度规则**插件，基于官方 **MCP App + Rules** 架构，灵感与核心逻辑参考自 [@WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)。

- **跨平台**：支持 **Windows / macOS / Linux**
- **开箱即用**：发行包已包含预构建单文件产物，**无需 `npm install`**；没有系统 Node.js 时自动使用 Antigravity 内置的 `agy-node`
- **零侵入**：免调试端口、免重启、零 CDP 注入，不修改 `~/.gemini/config/config.json`，不随客户端升级失效

## 参考与致谢 / Credits

本项目是对原作者 **[@WhiteBr1ck](https://github.com/WhiteBr1ck)** 的开源项目 **[agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)**（MIT License）的精简与重构版本。感谢原作者的出色工作与开源贡献！

主要参考与移植自 `agy-powertools` 的部分：
- 本地 SQLite + Protobuf 会话解析与计费/汇率估算逻辑
- 用量概览指标卡、53×7 热力图、模型健康时间线、分布环形图、项目用量统计与速度计算
- 阶段进度提示思路（本版已改为适配原生状态栏折叠体验）
- 跨平台 `agy-node` 回退探测及 Windows 非 ASCII 用户目录 Node 路径适配策略

本项目在此基础上仅保留 **「用量概览」** 和 **「状态栏进度规则」** 两项能力，并改用官方 **MCP App + Rules** 实现（零 CDP 注入）。如需多账号切换、免 TUN 代理、会话分支、紧凑排版、翻译或完整增强体验，请直接使用原项目 **[WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)**。

## 包含功能

### 1. Usage 用量概览（MCP App）
在 Antigravity 左侧栏和右侧辅助栏 `+` 菜单提供 **Usage** 入口，只读解析本机桌面端 `~/.gemini/antigravity/conversations/*.db`（Windows 为 `%USERPROFILE%\.gemini\antigravity\conversations\*.db`）：

- **时间范围筛选**：今天（默认）、本轮额度内、最近 24 小时、昨天、本周、最近 7 天、本月、最近 30 天、全部时间、自定义日期范围。
- **本轮额度内（macOS / Windows 桌面版）**：使用标准安装位置的 Antigravity 桌面版自动查询 Gemini 周额度，无需额外安装 CLI 或输入日期。只统计本机 Gemini 用量，不计 Claude／GPT，也不是官方扣额账单。起点通常按下次周重置时间倒推 7 天；如果本周内有已确认的全员 Gemini 补额，改用最新的公告发布时间估算起点（不是账号实际到账时间），下次周重置时间不变。公告数据来自 [Antigravity Resets](https://antigravityreset.online/timeline/)（CC BY 4.0），不发送账号信息或用量记录；公告源不可用时按常规周周期计算。无法读取周额度时明确提示，不退回「最近 7 天」。
  - 切回「本轮额度内」时优先复用有效的周周期，统计最新的本机用量，无需等后台查询。没有有效周期时立即显示读取提示；点「刷新」仍会主动查询额度和补额公告。
- **显示选项（服务端持久化）**：
  - 币种切换：`USD` / `CNY`（自动缓存并刷新汇率，离线回退 `6.7`）
  - 计数单位：`K/M` / `万/亿`
  - 价格口径：`标准价` / `首发优惠`
- **3 张核心指标卡**（含 32 点折线图）：请求次数（成功/错误）、累计 Token（输入/输出 + 缓存命中率）、参考费用（含单次均价）。
- **用量热力图**：53×7（371 格），支持在 `Token / 请求 / 费用` 间即时切换。
- **模型健康时间线**：Top 8 活跃模型的 32 槽成功率分布。
- **用量分布**：Token 占比与费用占比双环形图及图例。
- **项目用量统计**：可点击联动的项目环形图 + 各项目 28 槽活动热力条（支持 `Token / 请求 / 费用` 切换与超过 6 个项目的展开/收起）。
- **模型数据统计表**：请求次数、Token、缓存命中率、参考费用、平均速度与峰值速度。
- **官方定价自动同步**：每次重启 Antigravity 启动插件、超过 24 小时或点击「刷新」时，自动从 Google AI Studio 与 Cloud 合作模型官方定价页同步最新模型单价并缓存到本地（支持 `HTTP_PROXY`/`HTTPS_PROXY`，离线自动无感回退内置/缓存价表）。
- **自动检测更新与热重载自更新**：进入页面自动检查最新版本（ETag 304 轻量缓存），发现可安装的新版本时高亮提示并展开「立即更新」面板。在同一次打开页面期间，收起后不会因同一版本的后续检查再次展开；须手动点击「立即更新」才下载安装。发行包启用 DEFLATE 压缩（约 `407 KB`）并支持系统代理探测与多通道回退下载，更新完成后支持进程内热重载 `dist/server-core.mjs` 免重启即时生效（仅在 `hooks.json`/`mcp_config.json` 变更时提示重载插件或重启客户端）。

### 2. 原生状态栏进度规则（Rules）
通过 `rules/AGENTS.md` 引导模型优先使用 Antigravity 原生 `update_focus` 折叠状态栏反馈阶段进展：
- 进入首个实质性工具阶段或切换阶段时，并行调用 `update_focus` 更新简短中文状态短语；
- 工具执行期间不在正文穿插中间进度文字，确保完成后思考与工具调用合并收进单个 `Worked for ...` 折叠区（保留完整总耗时），且不污染底部复制按钮内容；
- 仅在给出最终答复、确实需要用户确认/介入，或已启动异步后台任务/子代理且无其他主线工作、需结束本轮等待宿主自动唤醒时（输出 ≤20 字极短状态，避免空轮询或思考卡死）输出正文。

### 3. 单轮对话耗时页脚（PostInvocation Hook）
通过根目录 `hooks.json` 与 `dist/turn-duration-hook.mjs` 在每轮最终回复后自动注入一行只读 Markdown 页脚（`metadata.user_markdown`，不进模型上下文、不消耗 Token、不混入正文复制）：
- 极简单行展示：内置深浅主题自适应矢量仪表盘图标与双色排版（灰字标签 + 品牌蓝数值，如 `本轮耗时 13m 12s · 请求 35次 · Token 5.81M`，自动跟随面板中的 `K/M` / `万/亿` 单位偏好）；
- 自动识别并跳过异步后台任务与子代理等待期间的中间停顿（含 300s 进度心跳通知），仅在本轮真正收口后输出真实端到端总耗时。

## 安装（Windows / macOS / Linux）

下载并解压 Release 包（`agy-usage-stats-v*.zip`），或克隆仓库后在目录内运行对应命令（**无需管理员权限，无需 `npm install`**）：

### 方式一：Windows（PowerShell）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
```

### 方式二：macOS / Linux

```sh
sh ./install.sh
```

### 方式三：发给 AI Agent 自动安装

详见 [docs/INSTALL_AGENT.md](docs/INSTALL_AGENT.md)。

安装完成后，打开 Antigravity 的 **Customizations / Plugins** 页面刷新并启用 **Usage** 即可（安装器不会修改 `~/.gemini/config/config.json`）。

## 卸载

```powershell
# Windows (PowerShell)
powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
```

```sh
# macOS / Linux
sh ./uninstall.sh
```

末尾加 `--keep-settings` 可保留个人偏好设置（时间范围、币种、单位、价格口径）。卸载不会影响任何原生聊天记录、工作区文件或其他插件。

## Windows 注意事项

- **中文用户名路径**：若 Windows 用户目录包含中文/非 ASCII 字符，或 Antigravity 自带 `agy-node.cmd` 无法启动，安装器会自动探测纯 ASCII 路径下的 `node.exe`（`>= 22.13`）并写入已安装目录的 `mcp_config.json`。
- **PowerShell 兼容性**：`install.ps1` / `uninstall.ps1` 使用 UTF-8 BOM + CRLF 编码，且不调用 `[Environment]::GetFolderPath`，兼容 Windows PowerShell 5.1 中文环境及 `ConstrainedLanguage` 受限模式。

## 从源码构建与打包

开发环境需要 Node.js `>= 22.13`：

```bash
npm install
npm run build:release
npm test
```

产物位于 `release/agy-usage-stats-v1.0.0.zip` 及其 `.sha256` 校验文件，可直接上传到 GitHub Releases（**请同时上传 `.zip` 与 `.sha256`** 以启用面板内校验自更新）分发给 Windows / macOS / Linux 用户。

### 自动发版（GitHub Actions）

仓库已内置 [.github/workflows/release.yml](.github/workflows/release.yml)：同步修改 `package.json` 和 `plugin.json` 的 `version` 后直接 `git push` 到 `main`，GitHub Actions 会自动安装依赖、打包、运行测试，并创建对应版本的 GitHub Release 且上传 `.zip` 与 `.sha256`（未变更版本号的普通 push 仅执行构建与测试，不会重复发版）。

## 与 agy-powertools 的差异说明

- 未保存偏好时默认显示 **今天**；可在 macOS 和 Windows 桌面端选用 **本轮额度内**，不读取客户端内存或开启调试端口。
- 不合并读取 `~/.gemini/antigravity-cli` 的 CLI 用量数据。
- 进度反馈通过 `rules/AGENTS.md` 引导使用原生 `update_focus` 状态栏，不在正文输出中间汇报；如需 Codex 风格的正文实时阶段汇报并在完成后自动折叠，请直接使用完整版 `agy-powertools`。

## 许可证

[MIT License](LICENSE)。本项目部分模块参考并改编自 [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)（MIT License）。
