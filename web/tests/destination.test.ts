// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { test } from "node:test";
import { changes, providerDraft } from "../src/forms.ts";

test("换址要求明确处理请求头和查询参数，其他选项可以保留", () => {
  for (const field of ["default_headers", "default_query"]) {
    const original = { ...providerDraft(), connection_options: JSON.stringify({
      [field]: { token: "**********" }, timeout: 5,
    }) };
    const draft = { ...original, base_url: "https://new.invalid", clear: true };
    assert.throws(() => changes(draft, original, false), /高级管理/);
    assert.throws(() => changes({ ...draft, connection_options: original.connection_options + " " },
      original, false), /高级管理/);
    assert.deepEqual(changes({ ...draft, connection_options: '{"timeout":5}' }, original, false),
      { base_url: draft.base_url, api_key: null, connection_options: { timeout: 5 } });
    assert.deepEqual(changes({ ...original, name: "改名" }, original, false), { name: "改名" });
    const empty = { ...original, connection_options: JSON.stringify({ [field]: {} }) };
    assert.deepEqual(changes({ ...empty, base_url: draft.base_url }, empty, false), { base_url: draft.base_url });
    const hidden = { ...original, connection_options: "" };
    assert.throws(() => changes({ ...hidden, base_url: draft.base_url }, hidden, false), /高级管理/);
    const replaced = { [field]: { token: "new-value" } };
    assert.deepEqual(changes({ ...draft, connection_options: JSON.stringify(replaced) }, original, false),
      { base_url: draft.base_url, api_key: null, connection_options: replaced });
  }
});
