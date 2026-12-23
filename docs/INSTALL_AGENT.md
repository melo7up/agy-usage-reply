# Agent 安装指南（Usage / agy-usage-stats）

适用于 Antigravity、Codex 和其他可以执行本地命令的 Agent。本插件基于官方 **MCP App + Rules** 架构，**零 CDP 注入、无需调试端口、无需 `npm install`、不修改 `~/.gemini/config/config.json`**。

> 本插件精简并改编自 [WhiteBr1ck/agy-powertools](https://github.com/WhiteBr1ck/agy-powertools)（MIT License）。

## 安装步骤（已解压 Release 包或克隆仓库）

1. 确认目录内有 `plugin.json`（`name` 为 `agy-usage-stats`，`displayName` 为 `Usage`）以及预构建产物 `dist/server.mjs`、`dist/usage-app.html`。
2. 在插件根目录执行统一安装器：
   - **Windows (PowerShell)**：
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
     ```
   - **macOS / Linux**：
     ```sh
     sh ./install.sh
     ```
   安装器会优先使用系统 Node.js `>= 22.13`，若未安装则自动回退到 Antigravity 自带的 `agy-node`（Windows 为 `%APPDATA%\Antigravity\bin\agy-node.cmd`）。
3. 核对安装结果：检查 `~/.gemini/config/plugins/agy-usage-stats/.agy-usage-stats-install.json`（Windows 为 `%USERPROFILE%\.gemini\config\plugins\agy-usage-stats\.agy-usage-stats-install.json`）中的 `version` 和文件 SHA-256 校验通过。
4. 提醒用户在 Antigravity 的 **Customizations / Plugins** 页面刷新或启用 **Usage**。不要强制关闭正在运行会话的客户端。

## 可以直接发给他人使用的提示词

> 请帮我安装 Antigravity 插件 **Usage**（`agy-usage-stats`）：https://github.com/melo7up/agy-usage-reply 。先阅读 `README.md` 和 `docs/INSTALL_AGENT.md`，使用项目自带的统一安装脚本（Windows 用 `install.ps1`，macOS/Linux 用 `install.sh`）安装。不要修改其他插件或 `config.json`，也不要强制退出 Antigravity。安装后核对版本号并告诉我结果。

## 卸载步骤

- **Windows (PowerShell)**：
  ```powershell
  powershell -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
  ```
- **macOS / Linux**：
  ```sh
  sh ./uninstall.sh
  ```
- 保留个人偏好设置（时间范围、币种、单位、价格口径）时，追加 `--keep-settings`。
- 卸载不会影响任何原生聊天记录、工作区文件或其他插件。
