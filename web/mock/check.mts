// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
// 在 web 下依次运行 node mock/build.mts 和 node mock/check.mts。
import { providers, formats, parseCatalog } from "../src/catalog.ts";
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const preview = new URL("../dist/mock.html", import.meta.url);
const html = await readFile(preview, "utf8");
const license = await readFile(new URL("../third_party/lobe-icons/LICENSE", import.meta.url), "utf8");
assert.ok(html.includes(license));
assert.match(html, /所有商标、品牌名称和标志均为各自商标所有者的资产/);
const raw = { schemaVersion: 1, providers: [...providers].reverse() };
assert.deepEqual(parseCatalog(raw), providers);
const provider = providers[0]!;
const entry = provider.entries[0]!;
const invalid = (overrides: Partial<typeof provider>) =>
  assert.throws(() => parseCatalog({ schemaVersion: 1, providers: [{ ...provider, ...overrides }] }));
invalid({ defaultEntryId: "missing" });
invalid({ entries: [] });
invalid({ entries: [entry, entry] });
invalid({ entries: [entry, { ...entry, id: "duplicate" }] });
for (const baseUrl of ["http://example.invalid", "https://key@example.invalid", "https://example.invalid/?token=test",
  "https://example.invalid/#secret", "https://{workspace}.example.invalid"]) {
  invalid({ entries: [{ ...entry, baseUrl }], defaultEntryId: entry.id });
}
assert.throws(() => parseCatalog({ ...raw, schemaVersion: 2 }));
assert.throws(() => parseCatalog({ ...raw, providers: [provider, provider] }));
assert.throws(() => parseCatalog({ ...raw, providers: [
  { ...provider, defaultEntryId: entry.id, entries: [{ ...entry, apiFormat: "unsupported" }] },
] }), /apiFormat/);

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("request", request => {
    if (!request.url().startsWith("file:")) errors.push(request.url());
  });
  page.setDefaultTimeout(3500);
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  const add = () => click("添加供应商");
  const modal = page.getByRole("dialog");
  const cards = page.getByRole("article");
  const model = page.getByRole("tab", { name: "模型供应商" });
  const narrow = async () => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth &&
      [...document.querySelectorAll("dialog[open], dialog[open] section, article")].every(el => el.scrollWidth <= el.clientWidth)));
  };

  await page.goto(preview.href);
  await page.emulateMedia({ colorScheme: "dark" });
  const app = page.locator(".app");
  await expect(app).toHaveCSS("color-scheme", "light dark");
  const dark = await app.evaluate(el => getComputedStyle(el).backgroundColor);
  await page.getByLabel("预览外观").selectOption("light");
  await expect(app).toHaveCSS("color-scheme", "light");
  assert.notEqual(await app.evaluate(el => getComputedStyle(el).backgroundColor), dark);
  await app.evaluate(el => el.style.setProperty("--ghrah-ui-color-accent", "rgb(35, 80, 42)"));
  await expect(page.getByRole("button", { name: "添加供应商" })).toHaveCSS("background-color", "rgb(35, 80, 42)");
  await app.evaluate(el => el.style.removeProperty("--ghrah-ui-color-accent"));
  await click("添加 OpenAI");
  await expect(modal).toContainText("https://api.openai.com/v1");
  await click("取消");
  await expect(model).toHaveAttribute("aria-selected", "true");
  await expect(cards).toHaveCount(0);
  await add();
  const options = modal.locator(".options button");
  assert.deepEqual(await options.evaluateAll(buttons => buttons.map(b => b.getAttribute("aria-label"))),
    providers.map(p => p.name));
  await expect(modal).not.toContainText("个入口");
  const icons = modal.locator(".options img");
  await icons.evaluateAll(images => Promise.all(images.map(img => (img as HTMLImageElement).decode())));
  const urls = await icons.evaluateAll(images => images.map(img => img.getAttribute("src")));
  assert.equal(new Set(urls).size, html.match(/data:image\/svg\+xml/g)?.length);
  await expect(modal).toContainText("各商标均为其所有者的资产");
  const service = modal.getByLabel("服务入口");
  const address = modal.locator(".preview code");
  for (const preset of providers) {
    await click(preset.name);
    if (preset.entries.length === 1) await expect(service).toHaveCount(0);
    else await expect(service).toHaveValue(preset.defaultEntryId);
    for (const item of preset.entries) {
      if (preset.entries.length > 1) await service.selectOption(item.id);
      await expect(address).toHaveText(item.baseUrl);
      await expect(modal.locator(".preview span")).toHaveText(formats[item.apiFormat]);
      if (item.note) await expect(modal).toContainText(item.note);
    }
    await click("返回选择供应商");
  }
  await click("阿里云百炼");
  await service.selectOption("token-plan");
  await click("获取模型列表");
  await service.selectOption("token-plan-team");
  await page.waitForTimeout(650);
  await expect(modal.getByRole("checkbox")).toHaveCount(0);
  await expect(address).toHaveText("https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1");
  await click("获取模型列表");
  await expect(modal.getByRole("checkbox")).toHaveCount(3);
  await service.selectOption("token-plan");
  await expect(modal.getByRole("checkbox")).toHaveCount(0);
  await click("获取模型列表");
  await expect(modal.getByRole("checkbox")).toHaveCount(2);
  await click("保存");
  await expect(cards).toContainText("Token Plan");
  await click("编辑 阿里云百炼");
  await expect(service).toHaveValue("token-plan");
  const url = modal.getByLabel("接口地址");
  await url.fill("https://example.invalid/custom");
  await service.selectOption("api-cn");
  await click("取消");
  await expect(url).toHaveValue("https://example.invalid/custom");
  await service.selectOption("api-cn");
  await click("确认替换");
  await expect(url).toHaveValue("https://dashscope.aliyuncs.com/compatible-mode/v1");
  await click("取消");
  await click("管理模型");
  await expect(service).toHaveValue("token-plan");
  await expect(modal.getByRole("checkbox")).toHaveCount(2);
  await click("取消");
  await click("重置演示");
  await click("确认重置");
  await add();
  await click("DeepSeek");
  await expect(address).toHaveText("https://api.deepseek.com");
  await click("获取模型列表");
  await expect(modal.getByRole("checkbox")).toHaveCount(4);
  const chat = page.getByRole("checkbox", { name: "deepseek-chat" });
  const search = modal.getByRole("searchbox");
  await search.fill("CHAT");
  await expect(modal.getByRole("checkbox")).toHaveCount(1);
  await click("取消全选搜索结果");
  await search.fill("no-such-model");
  await expect(modal).toContainText("没有符合条件的模型");
  await search.clear();
  await expect(modal.getByRole("checkbox", { checked: true })).toHaveCount(3);
  await click("重新获取");
  await expect(chat).toBeEnabled();
  await expect(chat).not.toBeChecked();
  await click("保存");
  await expect(cards).toContainText("已启用 3 个模型");
  await expect(cards).not.toContainText("deepseek-chat");
  await click("编辑 DeepSeek");
  await expect(page.getByLabel("供应商名称")).toBeVisible();
  await click("取消");
  await click("管理模型");
  await expect(page.getByLabel("供应商名称")).toHaveCount(0);
  await click("全选");
  await click("取消全选");
  await click("取消");
  await expect(cards).toContainText("已启用 3 个模型");

  await add();
  await click("OpenRouter");
  await click("保存");
  await expect(cards).toHaveCount(2);
  await click("获取模型列表");
  await expect(modal).toContainText("已自动匹配 3 个模型的能力");
  await expect(modal).toContainText("未匹配");
  await click("保存");
  await expect(cards.last()).toContainText("已启用 4 个模型");
  await page.getByLabel("预览外观").selectOption("dark");
  await page.setViewportSize({ width: 390, height: 760 });
  await narrow();
  await add();
  await narrow();
  await click("自定义供应商");
  await click("保存");
  await expect(page.getByRole("alert")).toContainText("名称");
  await page.getByLabel("供应商名称").fill("自定义测试");
  await page.getByLabel("接口地址").fill("example.invalid");
  await click("保存");
  await expect(page.getByRole("alert")).toContainText("HTTP");
  await page.getByLabel("接口地址").fill("https://example.invalid/v1");
  await click("获取模型列表");
  await expect(modal).toContainText("未匹配");
  await narrow();
  await click("保存");
  await click("编辑 自定义测试");
  await click("移除");
  await click("确认移除");
  await expect(cards).toHaveCount(2);

  await page.getByRole("tab", { name: "MCP 供应商" }).click();
  await expect(cards).toHaveCount(0);
  await add();
  await page.getByLabel("供应商名称").fill("测试工具");
  await click("保存");
  await expect(cards).toContainText("测试工具");
  await model.click();
  await expect(cards).toHaveCount(2);
  await click("重置演示");
  await click("确认重置");
  await expect(cards).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 568 });
  await narrow();
  await add();
  await click("DeepSeek");
  await click("获取模型列表");
  await page.keyboard.press("Escape");
  await add();
  await click("Google Gemini");
  await service.selectOption("openai");
  await expect(address).toHaveText("https://generativelanguage.googleapis.com/v1beta/openai/");
  await page.waitForTimeout(650);
  await expect(modal.getByRole("checkbox")).toHaveCount(0);
  await narrow();
  await click("取消");
  await click("载入示例");
  await narrow();
  await page.reload();
  await expect(cards).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log("模型与 MCP 设置原型离线检查通过");
} finally {
  await browser.close();
}
