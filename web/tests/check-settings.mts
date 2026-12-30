// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";

const web = new URL("../", import.meta.url);
const read = (file: string) => readFile(new URL(file, web), "utf8");
const theme = await readFile(process.env.GHRAH_THEME_CSS ??
  new URL("../../ghrah-observer/ghrah-web-style/dist/theme.css", web), "utf8");
const js = await read("dist/connections.js");
assert.ok(js.includes(await read("third_party/lobe-icons/LICENSE")));
assert.ok(!js.includes("演示密钥") && !js.includes("demo-model"));
const browser = await chromium.launch();
const service = spawn(process.env.AGENTCONF_TEST_PYTHON ?? "python3.15", ["-B", "web/tests/settings_service.py"], {
  cwd: new URL("../", web), env: { ...process.env, PYTHONPATH: "src" }, stdio: ["pipe", "pipe", "inherit"],
});
const replies = createInterface({ input: service.stdout })[Symbol.asyncIterator]();
const calls: { action: string; body: any }[] = [];
let legacy = false;
let failOnce = true;
async function call(action: string, body = {}) {
  calls.push({ action, body });
  if (action === "endpoint_create" && (body as any).config.model_name === "demo-new" && failOnce) {
    failOnce = false;
    return { error: "CONFLICT" };
  }
  service.stdin.write(JSON.stringify([action, body]) + "\n");
  const line = await replies.next();
  assert.ok(!line.done);
  const value = JSON.parse(line.value);
  if (legacy && action === "status") value.result.browser_actions = ["provider_list"];
  return value;
}
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
  page.setDefaultTimeout(4000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.exposeFunction("dispatch", call);
  const files = new Map([
    ["https://settings.invalid/shell/vue.js", await read("node_modules/vue/dist/vue.esm-browser.prod.js")],
    ["https://settings.invalid/connections.js", js],
  ]);
  await page.route("**/*", route => {
    const url = route.request().url();
    if (files.has(url)) return route.fulfill({ contentType: "text/javascript", body: files.get(url) });
    if (url !== "https://settings.invalid/") { errors.push(url); return route.abort(); }
    return route.fulfill({ contentType: "text/html", body: `<!doctype html><meta charset="utf-8">
      <style>${theme}body{background:var(--ghrah-ui-color-canvas);margin:12px}#app{height:92vh}</style>
      <div id="app"></div><script type="module">
      import {createApp} from '/shell/vue.js'; import Settings from '/connections.js';
      let cached;
      const scope={setDirty(d){document.body.dataset.dirty=d;if(!d)cached=null},setPending(p){document.body.dataset.pending=p},
        getDraft(){return structuredClone(cached)},setDraft(value){cached=structuredClone(value);this.setDirty(true)}};
      window.cached=scope.getDraft;
      const host={async request(path,method,{body}) {
        if (!path.startsWith('/api/agentconf/')||method!=='POST') throw Error(path);
        const reply=await dispatch(path.slice(15).replaceAll('-','_'),body);
        if(reply.error)throw Object.assign(new Error(),{code:reply.error});
        return reply.result;
      }};
      let app;
      window.remount=()=>{app?.unmount();app=createApp(Settings,{host,scope});app.mount('#app')};
      window.remount();</script>` });
  });
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const modal = page.getByRole("dialog");
  const cards = page.getByRole("article");
  const remount = () => page.evaluate(() => (window as any).remount());
  const cached = () => page.evaluate(() => (window as any).cached());
  const shot = (name: string) => page.screenshot({ path: "dist/settings-" + name + ".png" });
  await page.goto("https://settings.invalid/");
  await expect(page.getByRole("tab", { name: "模型供应商" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("button", { name: "添加供应商", exact: true })).toBeVisible();
  await shot("empty");
  await click("添加供应商");
  await expect(modal).not.toContainText("个入口");
  await shot("picker");
  await click("Anthropic");
  const key = modal.getByLabel("密钥", { exact: true });
  await key.fill("not-cached-secret");
  await remount();
  const format = modal.getByLabel("新增模型接口格式");
  await expect(format).toHaveValue("anthropic.messages");
  await expect(key).toHaveValue("");
  await expect(modal.getByLabel("接口地址")).toHaveValue("");
  await modal.getByLabel("服务入口").selectOption("api");
  await expect(modal.getByLabel("接口地址")).toHaveValue("https://api.anthropic.com");
  await format.selectOption("google.generate_content");
  await remount();
  await expect(format).toHaveValue("google.generate_content");
  await expect(modal.getByLabel("接口地址")).toHaveValue("");
  assert.ok(!calls.some(c => c.action === "provider_discover" || c.action === "provider_create"));
  await click("取消");
  await click("放弃更改");
  await click("添加供应商");
  await click("阿里云百炼");
  await key.fill("replace-this");
  await modal.getByLabel("服务入口").selectOption("token-plan-team");
  await click("确认切换");
  await expect(key).toHaveValue("");
  await expect(modal).toContainText("token-plan.cn-beijing");
  await click("返回选择供应商");
  if (await page.getByRole("button", { name: "放弃更改" }).count()) await click("放弃更改");
  await click("DeepSeek");
  await key.fill("example-fake-key");
  await expect(page.locator("body")).toHaveAttribute("data-dirty", "true");
  await modal.getByRole("button", { name: "获取模型列表", exact: true }).click();
  await expect(modal).toContainText("匹配能力档案 1");
  await modal.getByRole("checkbox", { name: "demo-new" }).check();
  await shot("editor");
  await click("保存");
  await expect(modal.getByRole("alert")).toContainText("已写入 2 项");
  await click("保存");
  await expect(cards).toContainText("已启用 2 个模型");
  await expect(page.locator("body")).toHaveAttribute("data-dirty", "false");
  assert.equal(calls.filter(c => c.action === "provider_create").length, 1);
  const fields = calls.find(c => c.action === "provider_create")!.body.config;
  assert.deepEqual(Object.keys(fields).sort(), ["api_key", "base_url", "connection_options", "name", "provider_type"]);
  const endpoints = (await call("endpoint_list")).result.items;
  assert.equal(endpoints.length, 2);
  assert.equal(endpoints.find((e: any) => e.model_name === "deepseek-chat").capabilities_key, "deepseek/deepseek-chat");
  await shot("cards");
  await page.reload();
  await click("编辑 DeepSeek");
  await expect(key).toHaveValue("");
  await expect(modal.getByLabel("接口地址")).toHaveValue("");
  await modal.getByLabel("供应商名称").fill("样本");
  await key.fill("not-cached-secret");
  await modal.getByLabel("接口地址").fill("https://not-cached.invalid/v1");
  await key.fill("not-cached-secret");
  assert.ok(!JSON.stringify(await cached()).includes("not-cached"));
  await remount();
  await expect(modal.getByLabel("供应商名称")).toHaveValue("样本");
  await expect(key).toHaveValue("");
  await expect(modal.getByLabel("接口地址")).toHaveValue("");
  assert.ok(!calls.some(c => c.action === "provider_update"));
  await click("保存");
  await expect(cards).toContainText("样本");
  assert.deepEqual(calls.findLast(c => c.action === "provider_update")!.body.config, { name: "样本" });
  await click("管理模型");
  await click("重新获取");
  await expect(modal.getByRole("button", { name: "重新获取" })).toBeVisible();
  assert.deepEqual(Object.keys(calls.findLast(c => c.action === "provider_discover")!.body).sort(),
    ["api_format", "expected_revision", "id"]);
  await modal.getByRole("checkbox", { name: "demo-new" }).uncheck();
  await click("保存");
  await expect(modal).toContainText("将删除");
  await click("确认保存");
  await expect(cards).toContainText("已启用 1 个模型");
  await page.setViewportSize({ width: 360, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await click("编辑 样本");
  await modal.getByLabel("接口地址").fill("https://another.invalid/v1");
  await click("保存");
  await expect(modal.getByRole("alert")).toContainText("重新输入密钥");
  await expect(modal.getByRole("alert")).toBeInViewport();
  await shot("mobile");
  assert.ok(await page.evaluate(() => [...document.querySelectorAll("html,dialog,dialog section")].every(el => el.scrollWidth <= el.clientWidth)));
  await click("取消");
  await click("放弃更改");
  await click("高级管理");
  await expect(page.getByRole("tab", { name: "模型端点" })).toBeVisible();
  await click("样本");
  await modal.getByLabel("名称", { exact: true }).fill("高级草稿");
  await modal.getByLabel("密钥", { exact: true }).fill("not-cached");
  await remount();
  await expect(modal.getByLabel("名称", { exact: true })).toHaveValue("高级草稿");
  await expect(modal.getByLabel("密钥", { exact: true })).toHaveValue("");
  const { target } = await cached();
  await call("provider_update", { id: target.id, expected_revision: target.revision, config: { name: "另一次编辑" } });
  await remount();
  await expect(page.getByRole("alert")).toContainText("未套用草稿");
  await expect(modal).toHaveCount(0);
  await click("放弃草稿");
  assert.equal(await cached(), null);
  await click("返回供应商");
  await page.getByRole("tab", { name: "MCP 供应商" }).click();
  await click("添加供应商");
  await modal.getByLabel("名称", { exact: true }).fill("测试工具");
  await remount();
  await expect(modal.getByLabel("名称", { exact: true })).toHaveValue("测试工具");
  await click("保存");
  await expect(cards).toContainText("测试工具");
  await page.getByRole("tab", { name: "MCP 服务" }).click();
  await expect(page.getByRole("button", { name: "新建 MCP 服务" })).toBeEnabled();
  legacy = true;
  await page.reload();
  await click("添加供应商");
  await click("自定义供应商");
  await expect(modal).toContainText("未开放自动获取");
  await modal.getByLabel("供应商名称").fill("本地");
  await modal.getByLabel("接口地址").fill("http://localhost:1234/v1");
  await modal.getByLabel("模型 ID").fill("manual");
  await click("保存");
  await expect(cards).toHaveCount(2);
  assert.deepEqual(errors, []);
  console.log("正式设置页与临时 Agentconf 库联验通过");
} finally {
  service.stdin.end();
  await browser.close();
}
