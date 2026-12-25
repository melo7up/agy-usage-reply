# agy-usage-reply 开发协作规则

- **发版与发布 Release**：当用户说“发版”“发布新版本”“提交发布”或希望触发 GitHub Release 时，先读取并遵循 [.agents/skills/release-plugin/SKILL.md](.agents/skills/release-plugin/SKILL.md)，通过 `npm run release -- <patch|minor|major|current|X.Y.Z> -m "<message>"` 执行。脚本会自动同步 `package.json` 与 `plugin.json` 版本号、构建 `dist/` 与 `release/`、运行测试（失败回滚）、提交并推送到 `main`，随后由 `.github/workflows/release.yml` 自动创建 Release 并上传 `.zip` 与 `.sha256`。
- **普通代码提交**：不打算发新版本时不要修改版本号；推送到 `main` 后 GitHub Actions 仅执行构建与测试，不会重复发版。
- **规则文件区分**：本文件（根目录 `AGENTS.md`）仅用于本仓库开发协作记忆，不会被打包进插件发行包；分发给终端用户的规则位于 `rules/AGENTS.md`。
