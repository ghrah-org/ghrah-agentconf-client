# ghrah-agentconf-client 开发约定

- 本仓是模型与 MCP 设置模块的唯一源码维护仓，开发以 `main` 为基线。设置应用维护者在这里修改服务、设置页、声明、测试和配方。`migration/agentconf-client` 保留导入历史，原 monorepo 副本已冻结，不再回写。
- 本仓分别交付 [ghrah-agentconf-client](ghrah/recipe.toml) 和 [agentconf-settings-web](web/ghrah/recipe.toml)。通用 SDK、TUI 和数据库迁移归独立的 `agentconf` 项目。设置宿主归 `ghrah-system-settings`，组合与选版归 `ghrah` 发行仓。
- `src/ghrah_agentconf_client/` 通过 Agentconf SDK 读写配置。数据库格式和迁移由该 SDK 管理。只读目录不初始化数据库，浏览器只得到脱敏视图。测试使用临时目录和虚构数据。
- `services/agentconf-client.toml` 管理服务和浏览器路由。`web/src/` 使用严格 TypeScript。Observer 宿主提供 Vue，发布客户端与宿主类型的原始归档按 `tools/inputs.json` 核验。更新归档时同步调整依赖锁和配方。
- Python 用 uv 和 3.15，Web 用 Node 26 和 pnpm 12。公开 Python 函数提供类型标注和中文说明，生产文件不超过 600 行，测试文件不超过 800 行。提交使用 Conventional Commits 和中文说明。
- 依照 [README](README.md) 运行两份配方、安装后测试与浏览器验收。仅增加内容变化的包的修订。升级对照需要原始成员、组合声明和平台依赖锁。
