# ghrah-agentconf-client

这个应用把模型提供商、模型端点和 MCP 连接接入 ghrah 的实例设置。模型目录可以单独使用。配置的持久化、兼容性检查和迁移由 Python 库 `agentconf` 负责。应用只通过 SDK 读写，拒绝自动迁移旧数据库。

| 制品 | 内容 | 使用条件 |
| --- | --- | --- |
| `ghrah-agentconf-client` | Python 服务、[服务声明](services/agentconf-client.toml)、Observer 发布客户端 wheel | 0.3.0-alpha.0 修订 5，安装依赖为 Kernel 0.1.0-alpha.0 最低修订 4 |
| `agentconf-settings-web` | 导出 `agentconf/connections.js`，在 `agentconf.connections` 登记 | 0.3.0-alpha.0 修订 8。组合将资源绑定到服务，提供 Observer 宿主、Vue 和路由授权 |

独立 Python wheel 的 `observer` 可选依赖只在受管登记时使用。桌面服务包随附一份原始客户端 wheel，组合无需另装系统包。同一安装代只能有一个成员提供该 Python 包。服务本身继续使用 `/scheme/agentconf/default` 和 `ghrah.agentconf/v1`，浏览器只进入获准的 `/browser` 动作。

## 编辑恢复

设置页可通过宿主作用域的可选 `getDraft` 和 `setDraft` 在同一桌面内恢复编辑。恢复已有记录时，重新读取对应类型、对象编号和数据修订。记录修改、删除或暂时不可读时，页面保留未保存状态并提供重试、放弃两个选项。新建供应商恢复原接口格式。请重新选择服务入口或填写地址，再核对并提交。旧宿主仍可使用原来的编辑保护。

[草稿字段](web/src/recovery.ts)仅包括供应商名称及类型、目录支持的新增模型接口格式和匹配的入口编号、模型端点名称及模型属性、MCP 供应商名称及厂商、MCP 服务名称及超时值。每个文本字段最多 512 个字符。密钥、地址、连接选项、命令、环境变量、认证配置、模型勾选和删除意图不交给宿主。恢复不会自动保存、获取远程模型或重发上次操作。若只编辑了不支持恢复的内容，重启后需重新输入。

## 离线构建

在 Linux x86_64 上准备 Python 3.15.2、uv、Node 26、pnpm 12、mei 和 Bubblewrap。将 `python3.15` 与 `mei` 加入 PATH。提前缓存 [Python 构建工具](uv-build-constraints.txt)、[测试依赖](tools/tests-linux-x86_64.txt)和 [Web 依赖](web/pnpm-lock.yaml)。在干净检出中任选一份配方运行，输出目录须尚未创建。

```sh
mei recipe build . --out dist/service
mei recipe build web --out dist/web
```

交付时将 `KERNEL` 和 `OBSERVER` 分别指向包含 [指定 SDK 归档](tools/inputs.json) 的目录，`WHEELS` 指向 [运行依赖](tools/runtime-linux-x86_64.txt) 对应的 wheel 目录。使用全新虚拟环境核对无界面导入，再加入发布客户端，从安装后的 wheel 运行测试。

```sh
python3.15 -I -B tools/deliver.py --kernel "$KERNEL" --observer "$OBSERVER" \
  --wheelhouse "$WHEELS" --out dist/release
(cd dist/release && sha256sum -c SHA256SUMS)
```

[交付程序](tools/deliver.py)记录来源、文件清单、归档摘要和原生依赖。用 `--development` 可试构建未提交的变更。试构建的回执不用于正式交付。

## 模型与 MCP 供应商

模型页按供应商显示连接与已启用模型。选择品牌和服务入口后，页面填写地址及新增端点的接口格式。可直接保存连接，或点击“获取模型列表”，按需勾选模型后保存。已有端点在重新获取时保留，取消勾选已有端点会在保存前提示删除。高级管理保留完整连接选项、端点、能力表和解析预览。MCP 页提供共享供应商卡片和独立的服务管理入口。

在[供应商目录](web/src/providers.json)维护品牌、默认入口和各入口的完整基础地址、接口格式与可选提示 `note`。品牌按 `sortKey` 排序，入口按数组顺序显示。构建时[校验目录](web/src/catalog.ts)，按 `icon` 或品牌 ID 选取 Lobe Icons，找不到时使用通用图标。新增入口无需修改渲染代码。

设置服务修订 5 新增 `provider_discover`。仅在用户请求时向目标服务读取模型列表，支持公网 HTTPS 默认端口，不使用重定向或代理。草稿请求使用显式地址和新密钥，已保存的连接按 ID 和修订读取，浏览器不回读原密钥和完整路径。旧版服务、内网地址或不提供列表的套餐可手动输入模型 ID。套餐适用范围需按厂商说明核对。

目录、图标键和入口 ID 仅由 Web 消费。能力绑定按本地 LLM 档案精确匹配。一次保存涉及多个对象时逐项提交，失败后提示已完成数量，可继续处理未完成项。已有连接换地址时需重新输入密钥或明确清除，已有端点仍保留原协议。

在含本项目 Python 运行及测试依赖的 3.15 环境中运行以下检查。使用与原型相同的 Chromium 和主题文件。脚本加载正式 Web 产物，用临时数据库测试实际服务读写，替代宿主传输和厂商响应。

```sh
node --test web/tests/*.test.ts
AGENTCONF_TEST_PYTHON="$(command -v python3.15)" pnpm --dir web run test:settings
```

## 模型与 MCP 交互原型

[原型](web/mock/main.ts)使用模拟数据，刷新后清空。它与正式设置页共用 [Web 构建入口](web/build.mts)和控件样式。预览默认从同级仓库的 `ghrah-observer/ghrah-web-style/dist/theme.css` 读取已构建的主题。独立检出可将 `GHRAH_THEME_CSS` 指向 Observer 交付的同一份主题文件。

```sh
pnpm --dir web install --offline --frozen-lockfile --ignore-scripts
pnpm --dir web run build:mock
pnpm --dir web run test:mock
```

构建后用浏览器打开 `web/dist/mock.html`，也可用右上角的“载入示例”直接查看卡片。交互检查需要本机已安装 Playwright Chromium。正式配方只交付 `connections.js`，不包含原型和模拟数据。

[模拟模型与能力](web/mock/discovery.ts)单独维护。原型不接收真实密钥，不访问厂商服务，也不向 agentconf 写入数据。入口列表只演示配置方式，实际可用性和套餐限制以厂商说明及账号权限为准。

## 设置页升级验收

需要本地 Chromium 和四个已复装、使用默认模型库的可信主版安装代。安装代目录内应有 `runtime-plan.json` 和 `env/.venv`。依次选用旧版、仅替换设置页、再替换服务、同一应用与其他新版组件的组合。保持主版声明和平台锁一致，确保 Observer 端口可用。

```sh
pnpm --dir web install --offline --frozen-lockfile --ignore-scripts
pnpm --dir web run build
node web/tests/check-installed.mts "$OLD" "$WEB_ONLY" "$SERVICE" "$COMBINED"
```

[浏览器检查](web/tests/check-installed.mts)核对十个成员的归档摘要，在临时用户目录写入虚构的提供商、端点和 MCP 服务。它通过新设置页保存修改，最后回到旧版核对标识和修订。程序只输出组合信息及匿名记录标识，不使用真实模型服务。

## 许可与署名

本仓项目源码采用 [Apache-2.0](LICENSE)。[REUSE.toml](REUSE.toml) 沿用原仓的版权声明，文件头和相邻 `.license` 文件中的明确标注优先。外部依赖和随附材料各自保留上游许可。

迁仓时的 Git 作者署名包括 chenxya（另有同邮箱署名 ChenXYA）、AndrewY。完整贡献记录见 `git log`。此处按历史记录致谢，版权归各自权利人所有。

供应商图标使用 [Lobe Icons](https://github.com/lobehub/lobe-icons) 的静态 SVG 开发依赖 `@lobehub/icons-static-svg@1.107.0`，版权归 LobeHub 所有（2023）。[MIT 许可原文](web/third_party/lobe-icons/LICENSE)取自[本版对应的上游提交](https://github.com/lobehub/lobe-icons/blob/979a584b5e04a0354532c3ec296092ce57d9a9c9/LICENSE)。构建仅内联实际引用的图标，并在包含这些图标的产物中保留完整许可和商标声明。

所有商标、品牌名称和标志均为各自商标所有者的资产。页面仅使用它们识别相关供应商和产品，不表示相关权利人为九夏提供赞助或背书。

仓内的 [Observer 宿主类型归档](web/src/vendor/ghrah-observer-web-0.2.0.tgz)和[发布客户端 wheel](vendor/ghrah_observer_client-0.1.0-py3-none-any.whl)保留上游 Apache-2.0 许可，版本和摘要见[输入清单](tools/inputs.json)。
