# ghrah-agentconf-client

这个应用把模型提供商、模型端点和 MCP 连接接入 ghrah 的实例设置。模型目录可以单独使用。配置的持久化、兼容性检查和迁移由 Python 库 `agentconf` 负责。应用只通过 SDK 读写，拒绝自动迁移旧数据库。

| 制品 | 内容 | 使用条件 |
| --- | --- | --- |
| `ghrah-agentconf-client` | Python 服务、[服务声明](services/agentconf-client.toml)、Observer 发布客户端 wheel | 0.3.0-alpha.0 修订 15，安装依赖为 Kernel 0.1.0-alpha.0 最低修订 4 |
| `agentconf-settings-web` | 导出 `agentconf/connections.js`，在 `agentconf.connections` 登记 | 0.3.0-alpha.0 修订 10，含[随包图标](web/src/icons/manifest.json)。组合将资源绑定到服务，提供 Observer 宿主、Vue 和路由授权 |

独立 Python wheel 的 `observer` 可选依赖只在受管登记时使用。桌面服务包随附一份原始客户端 wheel，组合无需另装系统包。同一安装代只能有一个成员提供该 Python 包。服务本身继续使用 `/scheme/agentconf/default` 和 `ghrah.agentconf/v1`，浏览器只进入获准的 `/browser` 动作。

## 编辑恢复

设置页可通过宿主作用域的可选 `getDraft` 和 `setDraft` 在同一桌面内恢复编辑。恢复已有记录时，重新读取对应类型、对象编号和数据修订。记录修改、删除或暂时不可读时，页面保留未保存状态并提供重试、放弃两个选项。新建供应商恢复原接口格式。请重新选择服务入口或填写地址，再核对并提交。旧宿主仍可使用原来的编辑保护。

[草稿字段](web/src/recovery.ts)仅包括供应商名称及类型、目录支持的新增模型接口格式和匹配的入口编号、模型端点名称及模型属性、MCP 供应商名称及厂商、MCP 服务名称及超时值。每个文本字段最多 512 个字符。密钥、地址、连接选项、命令、环境变量、认证配置、模型勾选和删除意图不交给宿主。恢复不会自动保存、获取远程模型或重发上次操作。若只编辑了不支持恢复的内容，重启后需重新输入。

## 离线构建

在 Linux x86_64 上准备 Python 3.15.2、uv、Node 26、pnpm 12、mei、MXC 1.3.0 的 `lxc-exec` 和 Bubblewrap。将 `python3.15`、`mei` 和 `lxc-exec` 加入 PATH。提前缓存 [Python 构建工具](uv-build-constraints.txt)、[测试依赖](tools/tests-linux-x86_64.txt)和 [Web 依赖](web/pnpm-lock.yaml)。在干净检出中任选一份配方运行，输出目录须尚未创建。

```sh
mei recipe build . --target linux-x86_64 --out dist/service
mei recipe build web --target linux-x86_64 --out dist/web
```

交付时将 `KERNEL` 和 `OBSERVER` 分别指向包含 [指定 SDK 归档](tools/inputs.json) 的目录，`WHEELS` 指向 [运行依赖](tools/runtime-linux-x86_64.txt) 对应的 wheel 目录。使用全新虚拟环境核对无界面导入，再加入发布客户端，从安装后的 wheel 运行测试。

```sh
python3.15 -I -B tools/deliver.py --kernel "$KERNEL" --observer "$OBSERVER" \
  --wheelhouse "$WHEELS" --out dist/release
(cd dist/release && sha256sum -c SHA256SUMS)
```

[交付程序](tools/deliver.py)记录来源、文件清单、归档摘要和原生依赖。用 `--development` 可试构建未提交的变更。试构建的回执不用于正式交付。

## 接口格式检查

在独立仓根执行 `mei recipe build ghrah/fractal.toml --development --out dist/with-checks`，生成受管版服务修订 17。该版使用独立 Observer 发布客户端，不再嵌入客户端 wheel。组合中需另选内核与 SDK 修订 7 或以上、受管设置修订 6、独立格式检查包 `ghrah-endpoint-format` 修订 2 和支持接纳的服务管理器。原有编辑与模型配置业务路由保持独立。

[受管服务入口](services/fractal/agentconf-client.toml)为 `ghrah_agentconf_client.managed`。只有引导方可在 `connections` 上调用 `check_admin`。其中 `discover` 按端点编号排序，最多返回 32 个端点的编号、所属供应商编号、数据修订和显示名。`snapshot` 仅回传当前活动的接纳项。两者均不返回接口凭据。发现和复核使用只读端点表，不读取供应商配置或解析连接。数据库缺失时发现结果为空，不建库。

每次取得检查引用前复核端点所属供应商与数据修订。交给独立检查提供者的业务数据只有接口格式类别。端点变更、撤回授权或数据库不可用时拒绝旧选择。受管版遇服务异常退出时请求管理器最多重试三次。未选入受管版的旧组合继续使用原声明和原入口。

## 模型与 MCP 供应商

模型页按供应商显示连接与已启用模型。选择品牌和服务入口后，页面填写地址及新增端点的接口格式。可直接保存连接，或点击“获取模型列表”，按需勾选模型后保存。已有端点在重新获取时保留，取消勾选已有端点会在保存前提示删除。高级管理保留完整连接选项、端点、能力表和解析预览。MCP 页提供共享供应商卡片和独立的服务管理入口。

在[供应商目录](web/src/providers.json)维护品牌、默认入口和各入口的完整基础地址、接口格式与可选提示 `note`。品牌按 `sortKey` 排序，入口按数组顺序显示。构建时[校验目录](web/src/catalog.ts)，按 `icon` 或品牌 ID 选取 Lobe Icons，找不到时使用通用图标。新增入口无需修改渲染代码。

### 自建反向代理和企业网关

点击「获取模型列表」时，设置服务在它所在的网络解析地址。支持 HTTP 和 HTTPS、IPv4 和方括号 IPv6、内网域名及自定义端口。OpenAI 兼容入口请填写接口根地址，例如 `http://gateway.example:8000/team/v1`。获取时保留路径前缀、Host 和端口，向 `/team/v1/models` 发请求。HTTPS 使用系统信任的证书，不自动降级。服务不使用环境代理、不跟随重定向。

**HTTP 传输的数据可能未加密。** 经过网络的密钥、对话和附件可能泄露或被篡改。请优先使用 HTTPS。公网及内网 HTTP 连接有密钥时，每次获取可选「取消」「不带密钥获取」或「本次带密钥获取」。选择匿名获取不会清空保存的密钥，也不影响后续对话使用的密钥。内网和回环目标即使不带密钥也需确认。本机指运行设置服务的机器。

浏览器状态的 `discovery_confirmation` 为真时，调用 `provider_discover` 可传 `confirmation: "prompt"`。需要确认时，服务只返回一次性确认值、来源、网络类别和是否携带密钥。确认后原请求带回该值，可用 `anonymous: true` 省略发往网关的认证头。确认两分钟内有效，仅限本次目标、已解析地址、接口格式、凭据和配置修订。草稿使用显式地址和新密钥，既有连接按 ID 和修订读取，浏览器不回读原密钥和完整路径。旧服务沿用原有获取范围，缺少能力或服务未提供列表时可手动输入模型 ID。

目录、图标键和入口 ID 仅由 Web 消费。能力绑定按本地 LLM 档案精确匹配。一次保存涉及多个对象时逐项提交，失败后提示已完成数量，可继续处理未完成项。已有连接换地址时需重新输入密钥或明确清除，已有端点仍保留原协议。如果配置了请求头或查询参数，请在高级管理中一并重新填写或移除 `default_headers` 和 `default_query`。这两项在换址时不能用掩码保留旧值。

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

构建后用浏览器打开 `web/dist/mock.html`，也可用右上角的“载入示例”直接查看卡片。交互检查需要本机已安装 Playwright Chromium。正式配方交付 `connections.js` 和桌面图标资源，不包含原型和模拟数据。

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

应用入口采用 [Fluent UI System Color Icons](https://github.com/microsoft/fluentui-system-icons)。[图标清单与 MIT 许可](web/src/icons/Fluent-MIT.txt)位于包内的 `icons/` 目录。

## 使用独立发布客户端的开发组合

[开发配方](ghrah/shared-client.toml)只构建服务修订 16，依赖独立的 `ghrah-observer-client` 0.1.0 修订 1，不再随服务携带客户端 wheel。组合另选设置页修订 10。固定挂载使用父应用 `system-settings` 的 `connections` 插槽。旧组合继续使用[原配方](ghrah/recipe.toml)和原交付流程，两套服务归档不能混装。
