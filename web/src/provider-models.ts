// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { h } from "vue";
import type { Endpoint, Profile, Provider } from "./client.ts";
import { providers, formats, type Format } from "./catalog.ts";
import { button } from "./provider-controls.ts";

export interface Choice {
  name: string;
  enabled: boolean;
  endpoint?: Endpoint;
  manual?: boolean;
  plannedName?: string;
  profile?: Profile;
}

export function brand(row: Provider) {
  return providers.find(p => p.providerType === row.provider_type);
}

// 只建议新增端点的协议。脱敏来源不足以还原套餐或完整路径。
export function suggestedFormat(row: Provider, endpoints: Endpoint[]): Format {
  const previous = endpoints.find(e => e.model_type === "llm" && Object.hasOwn(formats, e.api_format));
  if (previous) return previous.api_format as Format;
  const preset = brand(row);
  const matching = preset?.entries.filter(e => new URL(e.baseUrl).origin === row.base_url);
  return matching?.find(e => e.id === preset?.defaultEntryId)?.apiFormat ??
    matching?.[0]?.apiFormat ?? "openai.chat_completions";
}

export function match(profiles: Map<string, Profile>, providerType: string, name: string) {
  // 聚合平台可能已返回完整的能力键。无精确对应时不按前缀猜测。
  return profiles.get(providerType + "/" + name) ?? profiles.get(name);
}

export function availableModels(previous: Choice[], names: string[], providerType: string, profiles: Map<string, Profile>) {
  const rows = previous.filter(row => row.endpoint || row.manual);
  const known = new Set(rows.map(row => row.name));
  const enabled = new Map(previous.map(row => [row.name, row.enabled]));
  for (const name of new Set(names)) {
    if (known.has(name)) continue;
    const profile = match(profiles, providerType, name);
    rows.push({ name, profile, enabled: enabled.get(name) ?? (!!profile && names.length <= 10) });
  }
  return rows;
}

export function uniqueName(initial: string, names: Set<string>) {
  let name = initial;
  let counter = 2;
  while (names.has(name)) {
    const suffix = " " + counter++;
    name = Array.from(initial).slice(0, 256 - suffix.length).join("") + suffix;
  }
  return name;
}

export function badges(profile?: Profile, key?: string | null) {
  const caps = profile?.capabilities;
  const size = caps?.max_context_length;
  const tags = [
    typeof size === "number" && (size % 1_000_000 === 0 ? size / 1_000_000 + "M" :
      size % 1024 === 0 ? size / 1024 + "K" : size % 1000 === 0 ? size / 1000 + "K" : size.toLocaleString()),
    caps?.supports_reasoning === true && "推理", caps?.supports_vision === true && "视觉",
    caps?.supports_function_calling === true && "工具调用",
  ].filter(Boolean);
  return h("span", { class: "badges", title: profile?.model_key ?? key ?? "" },
    tags.length ? tags.map(tag => h("span", String(tag))) :
      [profile || key ? h("span", "已匹配") : h("span", { class: "unknown" }, "未匹配")]);
}

export function modelList(rows: Choice[], query: string, search: (s: string) => void) {
  if (!rows.length) return null;
  const visible = rows.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  const selectable = visible.filter(row => !row.endpoint);
  const all = selectable.every(row => row.enabled);
  return [
    h("p", "已选 " + rows.filter(r => r.enabled).length + " / " + rows.length +
      " · 匹配能力档案 " + rows.filter(r => r.profile || r.endpoint?.capabilities_key).length),
    h("div", { class: "filter between" }, [
      h("input", { type: "search", "aria-label": "搜索模型", placeholder: "搜索模型", value: query,
        onInput: (event: Event) => search((event.target as HTMLInputElement).value) }),
      !!selectable.length && button(all ? "取消全选新模型" : "全选新模型", () => {
        for (const item of selectable) item.enabled = !all;
      }, undefined, "text"),
    ]),
    visible.length ? h("div", { class: "list" }, visible.map(row =>
      h("label", { class: "model", key: row.endpoint?.id ?? "new/" + row.name }, [
        h("input", { type: "checkbox", checked: row.enabled, "aria-label": row.endpoint?.name ?? row.name,
          onChange: () => { row.enabled = !row.enabled; } }),
        h("span", [row.name, row.endpoint && h("small", { class: "connections-note" },
          " · " + (row.enabled ? row.endpoint.name : "待移除 " + row.endpoint.name))]),
        badges(row.profile, row.endpoint?.capabilities_key),
      ]))) : h("p", "没有符合条件的模型。"),
  ];
}
