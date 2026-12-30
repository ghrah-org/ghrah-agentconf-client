// SPDX-License-Identifier: Apache-2.0
import type { ObserverSettingsPageScope } from "@ghrah/observer-web/host";
import { formats, providers, type Format } from "./catalog.ts";
import type { Draft } from "./forms.ts";
import type { McpDraft } from "./mcp-forms.ts";

type Values = Draft | McpDraft;
type Identity = { id: string; revision: number };
type View = "simple" | "advanced" | "mcp";

// 仅收集可展示的名称和模型属性。地址、凭据、绑定、启动参数、选项和删除意图均不交给宿主。
const keys = {
  provider: ["name", "provider_type"],
  endpoint: ["name", "model_name", "model_type", "api_format", "custom_format", "capabilities_key"],
  "mcp-provider": ["name", "vendor"],
  "mcp-server": ["name", "timeout"],
} as const;

interface Selection {
  format: Format;
  entryId?: string;
}

function selection(type: unknown, value?: Selection): Selection | undefined {
  if (!value || typeof value.format !== "string" || !Object.hasOwn(formats, value.format)) return;
  const preset = providers.find(p => p.providerType === type);
  const entry = preset?.entries.find(e => e.id === value.entryId && e.apiFormat === value.format);
  return entry ? { format: value.format, entryId: entry.id } : { format: value.format };
}

export interface Snapshot {
  selection?: Selection;
  view: View;
  kind: Values["kind"];
  target: Identity | null;
  fields: Record<string, string | boolean>;
}

export interface RecoveryScope extends ObserverSettingsPageScope {
  setDraft?(value: Snapshot): void;
  getDraft?(): unknown;
  resume?: Snapshot;
  unavailable?(): void;
}

function collect(kind: Values["kind"], value: object) {
  const fields: Snapshot["fields"] = {};
  for (const key of keys[kind]) {
    const item: unknown = Reflect.get(value, key);
    if (key === "custom_format" ? typeof item === "boolean" :
        typeof item === "string" && item.length <= 512) fields[key] = item as string | boolean;
  }
  return fields;
}

export function snapshot(view: View, draft: Values, row?: Identity | null, choice?: Selection): Snapshot {
  const selected = view === "simple" && draft.kind === "provider" && selection(draft.provider_type, choice);
  return { ...(selected && { selection: selected }), view, kind: draft.kind, target: row ? { id: row.id, revision: row.revision } : null,
    fields: collect(draft.kind, draft) };
}

export function readDraft(value: unknown): Snapshot | undefined {
  if (!value || typeof value !== "object") return;
  const { view, kind, target, fields } = value as Snapshot;
  if (!(view === "simple" && kind === "provider" ||
        view === "advanced" && (kind === "provider" || kind === "endpoint") ||
        view === "mcp" && (kind === "mcp-provider" || kind === "mcp-server"))) return;
  if (target !== null && (!target || typeof target.id !== "string" || !target.id ||
      !Number.isSafeInteger(target.revision) || target.revision < 1)) return;
  if (!fields || typeof fields !== "object") return;
  const selected = view === "simple" && selection(fields.provider_type, (value as Snapshot).selection);
  return { ...(selected && { selection: selected }), view, kind, target: target && { id: target.id, revision: target.revision }, fields: collect(kind, fields) };
}

export function restore(saved: Snapshot, row: Identity | null, draft: Values): boolean {
  if (saved.kind !== draft.kind || saved.target?.id !== row?.id || saved.target?.revision !== row?.revision) {
    return false;
  }
  Object.assign(draft, collect(draft.kind, saved.fields));
  return true;
}

export function capture(scope: RecoveryScope, dirty: boolean, view: View, draft: Values | null, row?: Identity | null, choice?: Selection) {
  if (dirty && draft && scope.setDraft) scope.setDraft(snapshot(view, draft, row, choice));
  else scope.setDirty(dirty);
}
export const restored = "已恢复草稿，请核对后再保存。地址、密钥、模型勾选和高级连接选项需重新确认。";
