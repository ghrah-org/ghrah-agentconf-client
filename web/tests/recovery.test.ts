// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { readDraft, restore, snapshot } from "../src/recovery.ts";
import { endpointDraft, providerDraft } from "../src/forms.ts";
import { providerDraft as mcpDraft, serverDraft } from "../src/mcp-forms.ts";

const target = { id: "first", revision: 2 };

test("草稿只交给同类、同编号、同修订的对象，新建和编辑互不套用", () => {
  const saved = snapshot("advanced", { ...endpointDraft(), name: "拟改名" }, target);
  const current = endpointDraft();
  for (const row of [null, { ...target, revision: 3 }, { ...target, id: "second" }]) {
    assert.equal(restore(saved, row, current), false);
    assert.equal(current.name, "");
  }
  assert.equal(restore(saved, target, providerDraft()), false);
  assert.equal(restore(snapshot("advanced", current), target, current), false);
  assert.equal(restore(saved, target, current), true);
  assert.equal(current.name, "拟改名");
});

test("模型与 MCP 的敏感字段在保存和读取两端均被排除", () => {
  const secret = "fake-secret-do-not-keep";
  const drafts = [
    snapshot("simple", { ...providerDraft(), api_key: secret, base_url: secret, connection_options: secret }),
    snapshot("mcp", { ...mcpDraft(), key: secret, template: secret }),
    snapshot("mcp", { ...serverDraft(), command: secret, args: secret, env: secret, headers: secret, url: secret,
      reference: secret, options: secret, cwd: secret, template: secret }),
  ];
  for (const draft of drafts) {
    assert.ok(!JSON.stringify(draft).includes(secret));
    assert.deepEqual(readDraft({ ...draft, fields: { ...draft.fields, api_key: secret, key: secret, env: secret } }), draft);
  }
});

test("不把在途标记或损坏的身份用于恢复", () => {
  const saved = snapshot("simple", providerDraft(), target);
  for (const invalid of [{ interrupted: true }, { ...saved, view: "mcp" }, { ...saved, target: { id: "", revision: 2 } },
    { ...saved, target: { id: "first", revision: 0 } }]) assert.equal(readDraft(invalid), undefined);
});

test("只恢复目录支持的协议及同品牌、同协议的入口编号", () => {
  const draft = { ...providerDraft(), provider_type: "anthropic", base_url: "https://private.invalid" };
  const saved = snapshot("simple", draft, null, { format: "anthropic.messages", entryId: "api" });
  assert.deepEqual(readDraft(saved)?.selection, { format: "anthropic.messages", entryId: "api" });
  assert.ok(!JSON.stringify(saved).includes("private.invalid"));
  for (const format of ["unknown", "toString", "__proto__"]) {
    assert.equal(readDraft({ ...saved, selection: { format } })?.selection, undefined);
  }
  const selection = { format: "openai.responses", entryId: "api", api_key: "fake" };
  assert.deepEqual(readDraft({ ...saved, selection })?.selection, { format: "openai.responses" });
  assert.equal(readDraft({ ...saved, view: "advanced" })?.selection, undefined);
});
