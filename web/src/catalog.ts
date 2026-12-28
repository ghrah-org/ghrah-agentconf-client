// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import data from "./providers.json" with { type: "json" };

export const formats = {
  "openai.chat_completions": "OpenAI 兼容",
  "openai.responses": "OpenAI Responses",
  "anthropic.messages": "Anthropic Messages",
  "google.generate_content": "Google Gemini",
};
export type Format = keyof typeof formats;

export interface ServiceEntry {
  id: string;
  label: string;
  site?: string;
  baseUrl: string;
  apiFormat: Format;
  note?: string;
}

export interface Preset {
  id: string;
  name: string;
  sortKey: string;
  icon?: string;
  providerType: string;
  defaultEntryId: string;
  entries: ServiceEntry[];
}

export function entryLabel(entry: ServiceEntry) {
  return entry.site ? entry.label + " · " + entry.site : entry.label;
}

function check(ok: unknown, path: string): asserts ok {
  if (!ok) throw new Error("供应商目录字段无效或重复：" + path);
}

function nonblank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.trim() === value;
}

function identifier(value: unknown) {
  return nonblank(value) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
}

function publicUrl(value: unknown) {
  if (!nonblank(value) || !/^https:\/\/[^/]/.test(value) || /[\\\s?#{}]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return !!url.hostname && !url.username && !url.password && !value.split("/")[2]!.includes("@");
}

type RawEntry = Omit<ServiceEntry, "apiFormat"> & { apiFormat: string };
type RawProvider = Omit<Preset, "entries"> & { entries: RawEntry[] };

export function parseCatalog(raw: { schemaVersion: number; providers: RawProvider[] }): Preset[] {
  check(raw.schemaVersion === 1, "schemaVersion");
  check(Array.isArray(raw.providers) && raw.providers.length, "providers");
  const ids = new Set(["custom", "mcp"]);
  const providers = raw.providers.map((provider, index) => {
    check(identifier(provider?.id) && !ids.has(provider.id), "providers[" + index + "].id");
    const path = provider.id + ".";
    ids.add(provider.id);
    check(nonblank(provider.name), path + "name");
    check(identifier(provider.sortKey), path + "sortKey");
    check(identifier(provider.providerType), path + "providerType");
    check(provider.icon === undefined || identifier(provider.icon), path + "icon");
    check(Array.isArray(provider.entries) && provider.entries.length, path + "entries");
    const keys = new Set<string>();
    const labels = new Set<string>();
    const entries = provider.entries.map((entry, i): ServiceEntry => {
      check(identifier(entry?.id) && !keys.has(entry.id), path + "entries[" + i + "].id");
      keys.add(entry.id);
      const field = path + entry.id + ".";
      check(nonblank(entry.label), field + "label");
      check(entry.site === undefined || nonblank(entry.site), field + "site");
      check(entry.note === undefined || nonblank(entry.note), field + "note");
      check(publicUrl(entry.baseUrl), field + "baseUrl");
      check(nonblank(entry.apiFormat) && Object.hasOwn(formats, entry.apiFormat), field + "apiFormat");
      const result = { ...entry, apiFormat: entry.apiFormat as Format };
      const label = entryLabel(result);
      check(!labels.has(label), field + "label");
      labels.add(label);
      return result;
    });
    check(keys.has(provider.defaultEntryId), path + "defaultEntryId");
    return { ...provider, entries };
  });
  const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
  return providers.sort((a, b) => compare(a.sortKey, b.sortKey) || compare(a.id, b.id));
}

export const providers = parseCatalog(data);
