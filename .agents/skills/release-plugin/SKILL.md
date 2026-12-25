---
name: release-plugin
description: >-
  当用户要求发版、发布新版本、提交并发布或触发 Release 时使用。自动检查工作区改动、
  决定版本号，并通过 `npm run release` 同步版本号、构建、测试、提交并推送到 `main`，
  由 GitHub Actions 自动创建 Release 并上传安装包与 SHA-256 校验文件。
---

# 发布插件版本（release-plugin）

使用本技能执行本仓库的标准发版流程，不要手动只改一个版本号或跳过构建与测试。

## 步骤

1. **检查工作区改动**
   执行 `git status -sb` 与 `git diff --stat`，确认无临时文件、敏感文件或误改内容。

2. **确定目标版本号**
   - 若用户明确指定了 `patch`、`minor`、`major`、`current` 或具体版本号 `X.Y.Z`，直接采用。
   - 若用户未指定，读取当前 `package.json` 的 `version`，然后运行：
     ```bash
     git ls-remote --tags origin "v<current>"
     ```
     - 若远端尚无 `v<current>` tag（例如首次发布 `v1.0.0`），使用 `current`。
     - 若远端已存在 `v<current>` tag，按改动性质选择 `patch`（修复/小优化）或 `minor`（新功能）；不确定时简短向用户确认。

3. **拟定提交说明**
   写一句简洁准确的 commit message（例如 `feat: add auto update check` 或 `fix: handle empty cache`）。

4. **执行一键发版脚本**
   ```bash
   npm run release -- <target> -m "<commit message>"
   ```
   脚本会自动校验分支与版本一致性、同步更新 `package.json` 与 `plugin.json`、运行 `npm run build:release` 与 `npm test`（失败自动回滚版本号）、提交并推送到 `main`。

5. **汇报结果**
   向用户报告目标版本号、Commit SHA，以及 GitHub Actions 查看链接：
   `https://github.com/melo7up/agy-usage-reply/actions`
