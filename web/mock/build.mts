// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { connectionsStyles } from "../src/styles.ts";
import { bundle } from "../build.mts";

const root = new URL("./", import.meta.url);
const read = (file: string) => readFile(new URL(file, root), "utf8");
// 独立预览嵌入宿主交付的同一份默认主题。正式入口由 Observer 加载主题。
const theme = await readFile(process.env.GHRAH_THEME_CSS ??
  new URL("../../../ghrah-observer/ghrah-web-style/dist/theme.css", root), "utf8");
const js = await bundle("mock/main.ts", {
  minify: true, define: { "process.env.NODE_ENV": '"production"' },
});
const page = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>模型与 MCP · 九夏系统设置（演示）</title>
<style>
${theme}
@layer connections { ${connectionsStyles} }
${await read("style.css")}
${await read("../src/provider.css")}
</style>
</head>
<body><div id="app"></div>
<!-- ${await read("../node_modules/vue/LICENSE")} -->
<script>${js.replaceAll("</script", "<\\/script")}</script></body></html>`;
await mkdir(new URL("../dist/", root), { recursive: true });
await writeFile(new URL("../dist/mock.html", root), page);
