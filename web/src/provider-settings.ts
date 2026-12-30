// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { capture, restore, restored, type RecoveryScope } from "./recovery.ts";
import type { ObserverHost } from "@ghrah/observer-web/host";
import type { PropType } from "vue";
import { computed, defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { configApi, explain, type Endpoint, type Profile, type Provider } from "./client.ts";
import { entryLabel, formats, providers, type Format, type Preset, type ServiceEntry } from "./catalog.ts";
import { icon, logo } from "./art.ts";
import { button, picker, tool } from "./provider-controls.ts";
import { availableModels, badges, brand, match, modelList, suggestedFormat, uniqueName, type Choice } from "./provider-models.ts";
import { changes, httpWarning, providerDraft } from "./forms.ts";

type Screen = "picker" | "editor" | "discard" | "remove" | "replace" | "apply" | "confirm";
interface Confirmation {
  confirmation: string; origin: string; scope: "public" | "private" | "loopback"; has_key: boolean;
}
interface Discovery { models: string[]; limited: boolean }

export default defineComponent({
  inheritAttrs: false,
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    scope: { type: Object as PropType<RecoveryScope>, required: true },
    suspended: Boolean,
  },
  setup(props) {
    const api = configApi(props.host);
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const records = ref<Provider[]>([]);
    const endpoints = ref<Endpoint[]>([]);
    const available = ref(false);
    const approval = ref<Confirmation>();
    let supportsConfirmation = false;
    const loading = ref(true);
    const failure = ref("");
    const notice = ref("");
    const dialog = ref<HTMLDialogElement>();
    const screen = ref<Screen>("picker");
    const current = ref<Provider>();
    const preset = ref<Preset>();
    const draft = ref(providerDraft());
    const entryId = ref("");
    const entry = computed(() => draft.value.base_url ? preset.value?.entries.find(e => e.id === entryId.value) : undefined);
    const replacement = ref<ServiceEntry>();
    const expanded = ref(false);
    const initial = ref("");
    const format = ref<Format>("openai.chat_completions");
    const choices = ref<Choice[]>([]);
    const query = ref("");
    const manual = ref("");
    const error = ref("");
    const hint = ref("");
    const pending = ref(false);
    const discovering = ref(false);
    const additions = computed(() => choices.value.filter(c => !c.endpoint && c.enabled));
    const removals = computed(() => choices.value.flatMap(c => c.endpoint && !c.enabled ? [c.endpoint] : []));
    const dirty = computed(() => !!initial.value && (initial.value !== JSON.stringify(draft.value) ||
      !!additions.value.length || !!removals.value.length || !!manual.value));
    let lookup: AbortController | undefined;
    const profiles = ref(new Map<string, Profile>());
    // 同一页面内保留新增模型的协议建议，既不猜测套餐也不持久化入口标识。
    const remembered = new Map<string, { revision: number; format: Format }>();
    let back = false;

    function rememberDraft() {
      if (signal.aborted || props.scope.resume) return;
      capture(props.scope, dirty.value, "simple", draft.value, current.value,
        { format: format.value, entryId: entryId.value });
    }
    watch([dirty, draft, format, entryId], rememberDraft, { flush: "sync", deep: true });
    watch(pending, value => !lifetime.signal.aborted && props.scope.setPending(value), { flush: "sync" });
    onBeforeUnmount(() => {
      lifetime.abort();
      lookup?.abort();
    });

    async function refresh() {
      loading.value = true;
      failure.value = "";
      try {
        const status = await api.call<{ browser_actions?: string[]; discovery_confirmation?: boolean }>("status", {}, signal);
        supportsConfirmation = status.discovery_confirmation === true;
        available.value = !!status.browser_actions?.includes("provider_discover");
        const [rows, models] = await Promise.all([
          api.all<Provider>("provider-list", {}, signal), api.all<Endpoint>("endpoint-list", {}, signal),
        ]);
        if (signal.aborted) return;
        records.value = rows.sort((a, b) => (brand(a)?.sortKey ?? a.name).localeCompare(brand(b)?.sortKey ?? b.name, "en")
          || a.name.localeCompare(b.name));
        endpoints.value = models;
        if (models.some(m => m.capabilities_key) && available.value) void loadProfiles(signal);
      } catch (e) {
        if (!signal.aborted) failure.value = explain(e);
      } finally {
        loading.value = false;
      }
    }
    onMounted(async () => {
      await refresh();
      const saved = props.scope.resume;
      if (!saved || signal.aborted) return;
      if (failure.value) return props.scope.unavailable?.();
      if (saved.target) {
        const row = records.value.find(r => r.id === saved.target?.id);
        if (!row) return props.scope.unavailable?.();
        await edit(row, true, true);
      } else {
        add();
        restore(saved, null, draft.value);
        preset.value = providers.find(p => p.providerType === draft.value.provider_type);
        const previous = preset.value?.entries.find(e => e.id === saved.selection?.entryId);
        format.value = saved.selection?.format ?? preset.value?.entries.find(e => e.id === preset.value?.defaultEntryId)?.apiFormat ?? format.value;
        entryId.value = previous?.id ?? "";
        hint.value = restored + (previous ? " 请重新选择上次的入口「" + entryLabel(previous) + "」。" : "");
        props.scope.resume = undefined;
        rememberDraft();
        props.scope.setPending(false);
      }
    });
    const linked = (id: string) => endpoints.value.filter(e => e.provider_id === id);
    function show(view: Screen) {
      if (view !== "confirm") approval.value = undefined;
      screen.value = view;
      void nextTick(() => {
        if (!dialog.value?.open) dialog.value?.showModal();
        dialog.value?.querySelector("h2")?.focus();
      });
    }
    function stopLookup() {
      lookup?.abort();
      discovering.value = false;
    }
    function reset() {
      stopLookup();
      approval.value = undefined;
      initial.value = "";
      draft.value = providerDraft();
      current.value = preset.value = replacement.value = undefined;
      query.value = manual.value = entryId.value = hint.value = error.value = "";
      choices.value = [];
      format.value = "openai.chat_completions";
    }
    function close(toPicker = false) {
      reset();
      if (toPicker) show("picker");
      else dialog.value?.close();
    }
    function requestClose(toPicker = false) {
      if (pending.value) return;
      if (screen.value !== "editor" && screen.value !== "picker") return show("editor");
      if (!dirty.value) return close(toPicker);
      stopLookup();
      back = toPicker;
      show("discard");
    }
    function clearDiscovery() {
      stopLookup();
      choices.value = choices.value.filter(c => c.endpoint).map(c => ({ ...c, enabled: true }));
      query.value = hint.value = error.value = "";
    }
    function applyEntry(item: ServiceEntry) {
      clearDiscovery();
      manual.value = "";
      draft.value.base_url = item.baseUrl;
      draft.value.api_key = "";
      draft.value.clear = false;
      entryId.value = item.id;
      format.value = item.apiFormat;
      replacement.value = undefined;
    }
    function choose(select: HTMLSelectElement) {
      const next = preset.value?.entries.find(e => e.id === select.value);
      select.value = entry.value?.id ?? "";
      if (!next) { error.value = "请重新选择有效入口。"; return; }
      if (draft.value.api_key || (!entryId.value && draft.value.base_url) || additions.value.length || removals.value.length || manual.value) {
        stopLookup();
        replacement.value = next;
        show("replace");
      } else applyEntry(next);
    }
    function add(source?: Preset) {
      reset();
      notice.value = "";
      preset.value = source;
      expanded.value = !source;
      draft.value.provider_type = source?.providerType ?? "custom";
      if (source) {
        draft.value.name = uniqueName(source.name, new Set(records.value.map(r => r.name)));
        applyEntry(source.entries.find(e => e.id === source.defaultEntryId)!);
      }
      initial.value = JSON.stringify(draft.value);
      show("editor");
    }
    async function edit(row: Provider, details: boolean, recovering = false) {
      if (pending.value) return;
      if (!recovering) reset();
      notice.value = "";
      pending.value = true;
      try {
        const saved = await api.call<Provider>("provider-get", { id: row.id }, signal);
        if (signal.aborted) return;
        current.value = saved;
        preset.value = brand(saved);
        expanded.value = details;
        const next = providerDraft(saved);
        const baseline = JSON.stringify(next);
        const recoveredFormat = recovering ? props.scope.resume?.selection?.format : undefined;
        if (recovering) {
          if (!props.scope.resume || !restore(props.scope.resume, saved, next)) return props.scope.unavailable?.();
          props.scope.resume = undefined;
          hint.value = restored;
        }
        initial.value = baseline;
        draft.value = next;
        const models = linked(row.id);
        const last = remembered.get(saved.id);
        format.value = recoveredFormat ?? (last?.revision === saved.revision ? last.format : suggestedFormat(saved, models));
        choices.value = models.map(endpoint => ({ name: endpoint.model_name, enabled: true, endpoint,
          profile: profiles.value.get(endpoint.capabilities_key ?? "") }));
        show("editor");
        if (!details && !models.length && available.value && saved.revision === row.revision) void discover();
      } catch (e) {
        if (!signal.aborted && recovering) props.scope.unavailable?.();
        else if (!signal.aborted) failure.value = explain(e);
      } finally {
        pending.value = false;
      }
    }

    function validDestination() {
      const url = draft.value.base_url.trim();
      if (!url && current.value) return true;
      try {
        const parsed = new URL(url);
        if (["https:", "http:"].includes(parsed.protocol) && !parsed.username && !parsed.password &&
          !/[?#\\\s]/.test(url) && /^https?:\/\/[^/]/.test(url)) return true;
      } catch { /* 只提供固定文案，避免输出可能含密钥的内容。 */ }
      expanded.value = true;
      error.value = "请填写有效的 HTTP 或 HTTPS 地址，不含凭据、查询参数和片段。";
      return false;
    }

    async function loadProfiles(s: AbortSignal) {
      if (profiles.value.size) return;
      try {
        const rows = await api.all<Profile>("capability-list", available.value ?
          { model_type: "llm", hints: true } : { model_type: "llm" }, s);
        if (!s.aborted) profiles.value = new Map(rows.map(p => [p.model_key, p]));
      } catch {
        if (s !== signal && !s.aborted) hint.value = "能力档案暂不可用，仍可手动选择模型。";
      }
    }
    async function discover(anonymous = false) {
      if (discovering.value || !validDestination()) return;
      const approved = approval.value;
      if (approved) show("editor");
      lookup = new AbortController();
      const s = lookup.signal;
      const value = draft.value;
      const saved = current.value;
      discovering.value = true;
      hint.value = error.value = "";
      try {
        const request = {
          ...(value.base_url.trim() ? { base_url: value.base_url.trim() } :
            { id: saved!.id, expected_revision: saved!.revision }),
          ...(value.clear || value.api_key ? { api_key: value.clear ? "" : value.api_key } : {}),
          api_format: format.value,
          ...(approved ? { confirmation: approved.confirmation, anonymous } :
            supportsConfirmation ? { confirmation: "prompt" } : {}),
        };
        const result = await api.call<Discovery | Confirmation>("provider-discover", request, s);
        if (s.aborted) return;
        if ("confirmation" in result) {
          approval.value = result;
          show("confirm");
          return;
        }
        await loadProfiles(s);
        if (s.aborted) return;
        choices.value = availableModels(choices.value, result.models, value.provider_type, profiles.value);
        query.value = "";
        if (!result.models.length) hint.value = "未获取到可用模型，请手动添加。";
        else if (result.limited) hint.value = "只显示部分结果，其他模型可手动添加。";
      } catch (e) {
        if (!s.aborted) error.value = explain(e);
      } finally {
        if (!s.aborted) discovering.value = false;
      }
    }
    async function addManual() {
      const name = manual.value.trim();
      if (!name || name.length > 255 || /[\r\n\0]/.test(name)) { error.value = "请输入有效模型 ID。"; return; }
      stopLookup();
      lookup = new AbortController();
      const s = lookup.signal;
      discovering.value = true;
      await loadProfiles(s);
      if (s.aborted) return;
      discovering.value = false;
      const previous = choices.value.find(c => c.name === name);
      if (previous) previous.enabled = true;
      else choices.value.unshift({ name, enabled: true, manual: true, profile: match(profiles.value, draft.value.provider_type, name) });
      manual.value = query.value = error.value = "";
    }

    async function save(confirmed = false) {
      if (pending.value || discovering.value) return;
      const value = draft.value;
      const existing = current.value;
      error.value = "";
      value.name = value.name.trim();
      value.provider_type = value.provider_type.trim();
      if ((!value.name && !existing?.name_truncated) || (!value.provider_type && !existing?.provider_type_truncated)) {
        expanded.value = true;
        error.value = "请填写供应商名称和类型。";
        return;
      }
      if (!validDestination()) return;
      if (value.base_url.trim() && existing?.api_key_configured && !value.api_key && !value.clear) {
        error.value = "更换地址时，请重新输入密钥或明确选择清除原密钥。";
        return;
      }
      if (manual.value.trim()) {
        await addManual();
        if (signal.aborted || manual.value.trim() || error.value || !dialog.value?.open ||
            lookup?.signal.aborted || draft.value !== value || screen.value !== "editor") return;
      }
      if (existing?.name_truncated && !value.name && additions.value.length) {
        error.value = "原名称过长，请先在高级设置中修改供应商名称。";
        expanded.value = true;
        return;
      }
      if (!confirmed && (removals.value.length || (existing && value.base_url.trim() && linked(existing.id).length))) {
        show("apply");
        return;
      }
      let config;
      try {
        config = changes(value, existing ? providerDraft(existing) : null, !existing);
      } catch (failure) {
        error.value = (failure as Error).message;
        show("editor");
        return;
      }
      pending.value = true;
      let written = 0;
      try {
        let row: Provider;
        if (!existing) {
          row = await api.call<Provider>("provider-create", { config }, signal);
        } else if (Object.keys(config).length) {
          row = await api.call<Provider>("provider-update",
            { id: existing.id, expected_revision: existing.revision, config }, signal);
        } else {
          row = await api.call<Provider>("provider-get", { id: existing.id }, signal);
          if (row.revision !== existing.revision) {
            error.value = "供应商已发生变化，请关闭并重新打开配置。";
            show("editor");
            return;
          }
        }
        if (signal.aborted) return;
        if (!existing || Object.keys(config).length) written++;
        current.value = row;
        remembered.set(row.id, { revision: row.revision, format: format.value });
        draft.value = providerDraft(row);
        initial.value = JSON.stringify(draft.value);
        entryId.value = "";
        const names = new Set(endpoints.value.map(e => e.name));
        // 单条写入逐项确认，部分失败时保留未完成项，重试不会再次创建成功项。
        for (const item of additions.value) {
          // 响应丢失时复用同一名称，由 SDK 的唯一性约束阻止重复创建。
          const name = item.plannedName ??= uniqueName(item.name, names);
          const endpoint = await api.call<Endpoint>("endpoint-create", { config: {
            name, model_name: item.name, provider_name: row.name, model_type: "llm", api_format: format.value,
            capabilities_key: item.profile?.model_key ?? null,
          } }, signal);
          if (signal.aborted) return;
          written++;
          item.endpoint = endpoint;
          endpoints.value.push(endpoint);
          names.add(endpoint.name);
        }
        for (const item of removals.value) {
          await api.call("endpoint-delete", { id: item.id, expected_revision: item.revision }, signal);
          if (signal.aborted) return;
          written++;
          choices.value = choices.value.filter(c => c.endpoint?.id !== item.id);
          endpoints.value = endpoints.value.filter(e => e.id !== item.id);
        }
        close();
        notice.value = "已保存 " + row.name;
        await refresh();
      } catch (e) {
        if (!signal.aborted) {
          show("editor");
          error.value = (written ? "已写入 " + written + " 项，其余更改未完成。" : "") + explain(e);
          await refresh();
        }
      } finally { pending.value = false; }
    }

    async function remove() {
      const row = current.value;
      if (!row || pending.value || linked(row.id).length) return;
      pending.value = true;
      try {
        await api.call("provider-delete", { id: row.id, expected_revision: row.revision }, signal);
        if (signal.aborted) return;
        close();
        notice.value = "已移除 " + row.name;
        await refresh();
      } catch (e) {
        if (!signal.aborted) { error.value = explain(e); show("editor"); }
      } finally { pending.value = false; }
    }

    function fields() {
      const value = draft.value;
      const saved = current.value;
      const source = preset.value;
      const field = (label: string, key: "name" | "provider_type" | "base_url" | "api_key", placeholder = "") =>
        h("label", { class: ["field", key === "base_url" && "wide"] }, [label, h("input", {
          type: key === "api_key" ? "password" : "text", autocomplete: key === "api_key" ? "new-password" : "off",
          placeholder, value: value[key], disabled: key === "api_key" && value.clear,
          onInput(e: Event) {
            value[key] = (e.target as HTMLInputElement).value;
            if (key === "base_url") { entryId.value = ""; value.api_key = ""; }
            if (key !== "name") clearDiscovery();
            error.value = "";
          },
        })]);
      return [
        h("div", { class: "identity" }, [
          logo(source?.icon ?? source?.id ?? "custom"), h("h3", value.name || saved?.name || "自定义供应商"),
          h("button", { type: "button", class: "text details", "aria-expanded": expanded.value,
            onClick: () => { expanded.value = !expanded.value; } }, ["高级设置", icon("down", 15)]),
        ]),
        source && (source.entries.length > 1 || !entry.value) &&
          h("label", { class: "field entry" }, ["服务入口", h("select", {
            value: entry.value?.id ?? "", onChange: (e: Event) => choose(e.target as HTMLSelectElement),
          }, [
            !entry.value && h("option", { value: "", disabled: true },
              saved && !value.base_url ? "保留当前地址" : "自定义地址或协议"),
            ...source.entries.map(item => h("option", { key: item.id, value: item.id },
              entryLabel(item) + (item.id === source.defaultEntryId && item.label !== "默认" ? " · 默认" : ""))),
          ])]),
        expanded.value ? h("div", { class: "config" }, [
          field("供应商名称", "name", saved?.name_truncated ? "留空保留原名称" : "输入名称"),
          field("提供方类型", "provider_type", saved?.provider_type_truncated ? "留空保留原类型" : ""),
          h("label", { class: "field wide" }, ["新增模型接口格式", h("select", { value: format.value,
            onChange(e: Event) {
              format.value = (e.target as HTMLSelectElement).value as Format;
              entryId.value = "";
              clearDiscovery();
            },
          }, Object.entries(formats).map(([id, label]) => h("option", { value: id }, label)))]),
          field("接口地址", "base_url", saved ? "留空保留原地址 " + saved.base_url : "https://…"),
        ]) : h("div", { class: "preview", "aria-live": "polite" }, [
          h("code", value.base_url || (saved ? "保留当前地址 · " + saved.base_url : "尚未填写接口地址")),
          h("span", (saved ? "新增模型 · " : "") + formats[format.value]),
        ]),
        entry.value?.note && h("p", { class: "entry-note" }, entry.value.note),
        httpWarning(value, saved),
        field("密钥", "api_key", saved?.api_key_configured ?
          (value.base_url ? "地址已更换，请重新输入" : "已配置，留空保留") : "API Key"),
        saved?.api_key_configured && h("label", { class: "clear" }, [
          h("input", { type: "checkbox", checked: value.clear, onChange() {
            value.clear = !value.clear; value.api_key = ""; clearDiscovery();
          } }), "清除原密钥",
        ]),
      ];
    }

    function editor() {
      return h("section", { class: "editor" }, [h("fieldset", { disabled: pending.value }, [
        fields(),
        h("div", { class: "discovery" }, [
          h("div", { class: "between" }, [
            h("h3", "模型列表"),
            available.value && button(discovering.value ? "正在获取…" : choices.value.length ? "重新获取" : "获取模型列表",
              () => discover(), "fetch", "primary", discovering.value),
          ]),
          !available.value && h("p", "当前服务未开放自动获取，可以手动添加模型。"),
          !choices.value.length && h("p", "可以先保存供应商，稍后添加模型。"),
          h("fieldset", { disabled: discovering.value }, [
            h("div", { class: "filter between" }, [
              h("input", { value: manual.value, placeholder: "手动输入模型 ID", "aria-label": "模型 ID",
                onInput: (e: Event) => { manual.value = (e.target as HTMLInputElement).value; },
                onKeydown(e: KeyboardEvent) { if (e.key === "Enter" && !e.isComposing) void addManual(); } }),
              button("添加模型", addManual, "plus", "text", !manual.value.trim()),
            ]),
            hint.value && h("p", { role: "status" }, hint.value),
            modelList(choices.value, query.value, s => { query.value = s; }),
          ]),
        ]),
      ])]);
    }

    function modal() {
      const view = screen.value;
      const saved = current.value;
      const cancel = () => requestClose();
      const prompt = approval.value;
      const titles = { confirm: "确认获取模型列表", picker: "添加模型供应商", editor: saved ? "管理模型供应商" : "配置模型供应商",
        replace: "切换服务入口？", discard: "放弃未保存的更改？", remove: "移除供应商？", apply: "确认更改模型配置？" };
      const blocked = saved && linked(saved.id).length > 0;
      return h("dialog", { ref: dialog, "aria-label": titles[view],
        onCancel(e: Event) { e.preventDefault(); cancel(); },
        onKeydown(e: KeyboardEvent) { if (e.key === "Escape") e.stopPropagation(); },
      }, [
        h("div", { class: "heading" }, [
          view === "editor" && !saved && tool("返回选择供应商", () => requestClose(true), "back"),
          h("h2", { tabindex: -1 }, titles[view]), tool("关闭", cancel, "close"),
        ]),
        view === "picker" ? picker(add) : view === "editor" ? editor() : h("section", [
          view === "confirm" && prompt && h("div", { class: "gateway" }, [
            h("code", prompt.origin),
            prompt.scope === "loopback" && h("p", "此地址指向运行 AgentConf 服务的机器，可能与当前设备不同。"),
            prompt.scope === "private" && h("p", "此地址指向内网。请确认这是你信任的模型网关。"),
            prompt.origin.startsWith("http:") && h("p", { role: "alert" },
              "此连接使用 HTTP，传输的数据可能未加密。第三方可能读取或篡改请求和响应。" +
              (prompt.has_key ? "发送的 API 密钥也可能泄露。" : "") + "建议使用 HTTPS。"),
            h("p", prompt.has_key ? "仅在信任此服务和网络时发送密钥。本次选择不会更改保存的密钥。" : "本次请求不携带密钥。"),
          ]),
          view === "replace" && h("p", "切换到「" + entryLabel(replacement.value!) + "」将替换地址和协议，清空输入的密钥与本次模型选择。"),
          view === "discard" && h("p", "未保存的密钥和模型选择将被清空。"),
          view === "remove" && h("p", blocked ? "仍有端点引用此供应商，请先移除或迁移这些端点。" : "将移除「" + saved?.name + "」及其连接密钥。"),
          view === "apply" && httpWarning(draft.value, saved),
          view === "apply" && !!draft.value.base_url && h("p", "此连接上的已有端点将共用新地址，原接口格式保持不变。"),
          view === "apply" && !!removals.value.length && h("p", "将删除以下端点，引用它们的项目可能无法继续使用：" +
            removals.value.map(e => e.name).join("、")),
        ]),
        view === "editor" && error.value && h("p", { role: "alert", class: "save-error" }, error.value),
        view !== "picker" && h("footer", { class: { consent: !!prompt } }, [
          view === "editor" && saved && button("移除", () => { stopLookup(); show("remove"); }, "trash", "remove", pending.value),
          button(view === "discard" ? "继续编辑" : "取消", cancel, undefined, "cancel", pending.value),
          prompt?.has_key && button("不带密钥获取", () => discover(true), undefined, "primary"),
          prompt && button(prompt.has_key ? "本次带密钥获取" : "确认获取", () => discover(),
            undefined, prompt.has_key ? "danger" : "primary"),
          view === "discard" && button("放弃更改", () => close(back), undefined, "danger"),
          view === "replace" && button("确认切换", () => { applyEntry(replacement.value!); show("editor"); }, undefined, "primary"),
          view === "remove" && !blocked && button("确认移除", remove, undefined, "danger", pending.value),
          view === "apply" && button("确认保存", () => save(true), undefined, "danger", pending.value),
          view === "editor" && button(pending.value ? "正在保存…" : "保存", () => save(), undefined, "primary",
            pending.value || discovering.value || (!!saved && !dirty.value)),
        ]),
      ]);
    }
    function card(row: Provider) {
      const source = brand(row);
      const models = linked(row.id);
      return h("article", { key: row.id }, [
        h("div", { class: "identity" }, [
          logo(source?.icon ?? source?.id ?? "custom"),
          h("div", [h("h3", { title: row.name }, row.name),
            h("p", { title: row.base_url }, row.base_url + " · " + (row.api_key_configured ? "已配置密钥" : "未配置密钥"))]),
          tool("编辑 " + row.name, () => edit(row, true), "edit"),
        ]),
        h("div", { class: "summary" }, models.length ? models.map(item => h("div", { class: "model", key: item.id }, [
          h("span", { title: item.name }, item.model_name), badges(profiles.value.get(item.capabilities_key ?? ""), item.capabilities_key),
        ])) : h("p", "尚未添加模型")),
        h("div", { class: "bottom" }, [
          h("span", "已启用 " + models.length + " 个模型"),
          button(models.length || !available.value ? "管理模型" : "获取模型列表", () => edit(row, false), undefined, "text"),
        ]),
      ]);
    }
    function openPicker() { notice.value = ""; show("picker"); }
    return () => h("div", { class: "provider-ui", inert: props.suspended }, [
      notice.value && h("p", { role: "status" }, notice.value),
      loading.value ? h("p", { role: "status" }, "正在读取配置…") : failure.value ?
        h("p", { role: "alert" }, failure.value) :
        records.value.length ? h("div", { class: "cards" }, [
          ...records.value.map(card), button("添加供应商", openPicker, "plus", "add-card"),
        ]) : h("div", { class: "empty" }, [
          h("div", { class: "examples" }, providers.slice(0, 4).map(p => h("button", {
            type: "button", title: p.name, "aria-label": "添加 " + p.name, onClick: () => add(p),
          }, [logo(p.icon ?? p.id)]))),
          h("h2", "还没有模型供应商"), h("p", "添加供应商后，即可获取模型列表并自动匹配模型能力。"),
          button("添加供应商", openPicker, "plus", "primary large"),
        ]),
      !loading.value && button("刷新", refresh, "refresh", "text reload"),
      modal(),
    ]);
  },
});
