// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { providers } from "../src/catalog.ts";

// 原型快捷按钮和载入示例沿用目录顺序，换掉整份目录时仍能预览。
function demoPresets(ids: string[]) {
  const selected = providers.filter(p => ids.includes(p.id));
  return selected.length ? selected : providers.slice(0, ids.length);
}
export const shortcuts = demoPresets(["alibaba", "deepseek", "google", "openai"]);
export const examples = demoPresets(["deepseek", "openrouter"]);

// 模拟响应独立于公开地址目录，同一供应商的不同套餐可使用不同样本。
const samples = new Map<string, string[]>([
  ["alibaba", ["qwen-plus", "qwen-max", "qwen-vl-max", "qwen-demo-preview"]],
  ["alibaba/coding-plan", ["qwen-plus", "qwen-max"]],
  ["alibaba/token-plan", ["qwen-plus", "qwen-vl-max"]],
  ["alibaba/token-plan-team", ["qwen-plus", "qwen-max", "qwen-vl-max"]],
  ["anthropic", ["claude-sonnet-4-6", "claude-opus-4-6", "claude-haiku-4-5"]],
  ["deepseek", ["deepseek-v4-pro", "deepseek-v4-flash", "deepseek-chat", "deepseek-reasoner"]],
  ["google", ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite"]],
  ["moonshotai", ["kimi-k2.5", "kimi-k2-thinking", "kimi-k2"]],
  ["moonshotai/kimi-code-cn", ["kimi-for-coding"]],
  ["moonshotai/kimi-code-intl", ["kimi-for-coding"]],
  ["openai", ["gpt-5.1", "gpt-4.1", "gpt-4.1-mini", "o3-mini"]],
  ["openrouter", ["openai/gpt-4.1", "deepseek/deepseek-chat", "google/gemini-2.5-pro", "demo/preview"]],
  ["zhipuai", ["glm-5", "glm-4.6v", "glm-4.5-air"]],
  ["custom", ["openai/gpt-4.1-mini", "local-model"]],
]);

interface Profile {
  context: string;
  reasoning: boolean;
  vision: boolean;
  tools: boolean;
}

const simulatedProfiles = new Map<string, Profile>();
function register(provider: string, ids: string[], context: string, reasoning: boolean, vision: boolean, tools = true) {
  for (const id of ids) simulatedProfiles.set(provider + "/" + id, { context, reasoning, vision, tools });
}
register("deepseek", ["deepseek-v4-pro", "deepseek-v4-flash", "deepseek-reasoner"], "1M", true, false);
register("deepseek", ["deepseek-chat"], "1M", false, false);
register("alibaba", ["qwen-plus"], "1M", true, false);
register("alibaba", ["qwen-max"], "32K", false, false);
register("alibaba", ["qwen-vl-max"], "128K", false, true);
register("moonshotai", ["kimi-k2.5"], "256K", true, true);
register("moonshotai", ["kimi-k2-thinking"], "256K", true, false);
register("moonshotai", ["kimi-k2"], "128K", false, false);
register("zhipuai", ["glm-5"], "200K", true, false);
register("zhipuai", ["glm-4.6v"], "128K", true, true);
register("zhipuai", ["glm-4.5-air"], "128K", true, false);
register("openai", ["gpt-5.1"], "400K", true, true);
register("openai", ["gpt-4.1", "gpt-4.1-mini"], "1M", false, true);
register("openai", ["o3-mini"], "200K", true, false);
register("anthropic", ["claude-sonnet-4-6", "claude-opus-4-6"], "1M", true, true);
register("anthropic", ["claude-haiku-4-5"], "200K", true, true);
register("google", ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite"], "1M", true, true);

export interface Model {
  id: string;
  enabled: boolean;
  capabilities_key: string | null;
  profile?: Profile;
}

export function discover(providerId: string, entryId: string, previous: Model[]): Model[] {
  const ids = samples.get(providerId + "/" + entryId) ?? samples.get(providerId) ?? ["demo-model"];
  return ids.map(id => {
    const key = id.includes("/") ? id : providerId + "/" + id;
    const profile = simulatedProfiles.get(key);
    return { id, profile, capabilities_key: profile ? key : null,
      enabled: previous.find(row => row.id === id)?.enabled ?? true };
  });
}
