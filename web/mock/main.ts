// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { button, tool, picker } from "../src/provider-controls.ts";
import { computed, createApp, h, nextTick, ref } from "vue";
import { entryLabel, formats, type Format, type Preset, type ServiceEntry } from "../src/catalog.ts";
import { discover, examples as examplePresets, shortcuts, type Model } from "./discovery.ts";
import { icon, logo } from "../src/art.ts";

type Source = Pick<Preset, "id" | "name" | "icon" | "defaultEntryId" | "entries">;
const custom: Source = { id: "custom", name: "自定义供应商", defaultEntryId: "", entries: [] };
const mcp: Source = { id: "mcp", name: "MCP 供应商", defaultEntryId: "", entries: [] };

interface Connection {
  preset: Source;
  entryId: string;
  name: string;
  url: string;
  format: Format;
  models: Model[];
}

function connection(preset: Source): Connection {
  const entry = preset.entries.find(e => e.id === preset.defaultEntryId);
  return { preset, entryId: preset.defaultEntryId, name: entry ? preset.name : "",
    url: entry?.baseUrl ?? "", format: entry?.apiFormat ?? "openai.chat_completions", models: [] };
}

function selectedEntry(row: Connection) {
  return row.preset.entries.find(entry => entry.id === row.entryId);
}

function sampleModels(row: Connection) {
  return discover(row.entryId ? row.preset.id : "custom", row.entryId, row.models);
}

const tabs = { model: "模型供应商", mcp: "MCP 供应商" };
type Tab = keyof typeof tabs;
type Screen = "picker" | "editor" | "remove" | "reset" | "replace";

function badges(model: Model) {
  const p = model.profile;
  return h("span", { class: "badges", title: model.capabilities_key ?? "暂无对应的能力档案" },
    p ? [h("span", { title: "上下文长度" }, p.context), p.reasoning && h("span", "推理"),
      p.vision && h("span", "视觉"), p.tools && h("span", { class: "tools" }, "工具调用")] : [h("span", { class: "unknown" }, "未匹配")]);
}

createApp({
  setup() {
    const tab = ref<Tab>("model");
    const isMcp = computed(() => tab.value === "mcp");
    const rows = ref<Record<Tab, Connection[]>>({ model: [], mcp: [] });
    const current = computed(() => rows.value[tab.value]);
    const mode = ref("");
    const query = ref("");
    const dialog = ref<HTMLDialogElement>();
    const screen = ref<Screen>("picker");
    const draft = ref(connection(custom));
    const editing = ref(-1);
    const replacement = ref<ServiceEntry>();
    const expanded = ref(false);
    const pending = ref(false);
    const error = ref("");
    const notice = ref("");
    const selected = computed(() => draft.value.models.filter(row => row.enabled).length);
    let discoveryTimer: number;
    let noticeTimer: number;

    function notify(message: string) {
      clearTimeout(noticeTimer);
      notice.value = message;
      noticeTimer = window.setTimeout(() => { notice.value = ""; }, 2300);
    }
    function stopDiscovery() {
      clearTimeout(discoveryTimer);
      pending.value = false;
    }
    function show(view: Screen) {
      stopDiscovery();
      notice.value = error.value = "";
      screen.value = view;
      void nextTick(() => {
        if (!dialog.value?.open) dialog.value?.showModal();
        dialog.value?.querySelector<HTMLElement>("h2")?.focus();
      });
    }
    function close() {
      stopDiscovery();
      dialog.value?.close();
      draft.value = connection(custom);
      replacement.value = undefined;
    }
    function edit(preset: Source, index = -1) {
      editing.value = index;
      query.value = "";
      const original = current.value[index];
      const next = original ? { ...original, models: original.models.map(model => ({ ...model })) } : connection(preset);
      if (!original && next.name) {
        let n = 2;
        while (current.value.some(row => row.name === next.name)) next.name = preset.name + " " + n++;
      }
      draft.value = next;
      expanded.value = preset.id === "custom";
      show("editor");
    }
    function add() {
      if (isMcp.value) edit(mcp);
      else show("picker");
    }
    function clearModels(row: Connection) {
      stopDiscovery();
      row.models = [];
      query.value = error.value = "";
    }
    function applyEntry(row: Connection, entry: ServiceEntry) {
      clearModels(row);
      row.entryId = entry.id;
      row.url = entry.baseUrl;
      row.format = entry.apiFormat;
    }
    function changeEntry(row: Connection, select: HTMLSelectElement) {
      const entry = row.preset.entries.find(item => item.id === select.value);
      select.value = row.entryId;
      if (!entry) {
        error.value = "服务入口已失效，请重新选择。";
        return;
      }
      if (!row.entryId) {
        replacement.value = entry;
        show("replace");
      } else {
        applyEntry(row, entry);
      }
    }
    function validate() {
      error.value = "";
      const { name, url } = draft.value;
      if (!name.trim()) error.value = "请填写供应商名称。";
      else if (current.value.some((row, index) => index !== editing.value && row.name === name.trim())) {
        error.value = "名称已被使用，请换一个名称。";
      } else if (!isMcp.value) {
        try {
          const parsed = new URL(url.trim());
          if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password ||
              parsed.search || parsed.hash || /\s/.test(url.trim())) throw new Error();
        } catch {
          error.value = "请填写有效的 HTTP 或 HTTPS 地址，不含凭据、查询参数和片段。";
        }
      }
      if (error.value) expanded.value = true;
      return !error.value;
    }
    function fetchModels() {
      if (pending.value || !validate()) return;
      pending.value = true;
      discoveryTimer = window.setTimeout(() => {
        draft.value.models = sampleModels(draft.value);
        pending.value = false;
        expanded.value = false;
      }, 550);
    }
    function save() {
      if (pending.value || !validate()) return;
      const row = draft.value;
      row.name = row.name.trim();
      row.url = row.url.trim();
      if (editing.value < 0) current.value.push(row);
      else current.value[editing.value] = row;
      close();
      notify("已保存 " + row.name);
    }
    function examples() {
      rows.value.model = examplePresets.map(preset => {
        const row = connection(preset);
        row.models = sampleModels(row);
        return row;
      });
    }
    function confirm() {
      if (screen.value === "replace" && replacement.value) {
        applyEntry(draft.value, replacement.value);
        replacement.value = undefined;
        show("editor");
        return;
      }
      if (screen.value === "reset") {
        rows.value = { model: [], mcp: [] };
        tab.value = "model";
        notify("已重置演示");
      } else {
        current.value.splice(editing.value, 1);
        notify("已移除 " + draft.value.name);
      }
      close();
    }
    function switchTab(key: Tab) {
      tab.value = key;
      notice.value = "";
    }
    function pageHeader() {
      const hasData = rows.value.model.length || rows.value.mcp.length;
      return h("header", [h("div", { class: "bar" }, [
        h("div", [h("span", "系统设置"), h("h1", "模型与 MCP")]),
        h("div", { class: "actions" }, [
          h("span", { class: "demo", title: "仅使用模拟数据，刷新后清空" }, [icon("flask", 15), "演示模式"]),
          hasData ? button("重置演示", () => show("reset"), "refresh", "text")
            : !isMcp.value && button("载入示例", examples, undefined, "text"),
          h("select", {
            "aria-label": "预览外观", value: mode.value,
            onChange: (e: Event) => { mode.value = (e.target as HTMLSelectElement).value; },
          }, [h("option", { value: "" }, "跟随系统"), h("option", { value: "light" }, "浅色"),
            h("option", { value: "dark" }, "深色")]),
        ]),
      ])]);
    }
    function navigation() {
      return h("div", { class: "connections-nav", role: "tablist", "aria-label": "连接类型" },
        (Object.keys(tabs) as Tab[]).map(key => h("button", {
          role: "tab", id: key, "aria-selected": tab.value === key, "aria-controls": "providers", tabindex: tab.value === key ? 0 : -1,
          onClick: () => switchTab(key),
          onKeydown(event: KeyboardEvent) {
            if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
            const target = key === "model" ? "mcp" : "model";
            switchTab(target);
            document.getElementById(target)?.focus();
          },
        }, [icon(key === "model" ? "cube" : "plug"), tabs[key],
          rows.value[key].length > 0 && h("small", rows.value[key].length)])));
    }
    function empty() {
      return h("div", { key: "empty", class: "empty" }, [
        h("div", { class: "examples" }, isMcp.value ? [logo("mcp")] :
          shortcuts.map(preset =>
            h("button", { title: preset.name, "aria-label": "添加 " + preset.name, onClick: () => edit(preset) },
              [logo(preset.icon ?? preset.id)]))),
        h("h2", isMcp.value ? "还没有 MCP 供应商" : "还没有模型供应商"),
        h("p", isMcp.value ? "添加供应商，为 MCP 服务配置共享凭据。" : "添加供应商后，即可获取模型列表并自动匹配模型能力。"),
        button("添加供应商", add, "plus", "primary large"),
      ]);
    }
    function card(row: Connection, index: number) {
      const entry = selectedEntry(row);
      const enabled = row.models.filter(model => model.enabled);
      const manage = () => edit(row.preset, index);
      const openModels = () => {
        manage();
        if (!isMcp.value && !row.models.length) fetchModels();
      };
      return h("article", { key: row.name }, [
        h("div", { class: "identity" }, [logo(row.preset.icon ?? row.preset.id), h("div", [
          h("h3", { title: row.name }, row.name),
          h("p", { title: row.url }, isMcp.value ? "MCP 供应商" :
            entry && row.preset.entries.length > 1 ? entryLabel(entry) : new URL(row.url).host),
        ]), tool("编辑 " + row.name, () => { manage(); expanded.value = true; }, "edit")]),
        !isMcp.value && h("div", { class: "summary" }, enabled.length
          ? enabled.map(model => h("div", { class: "model" }, [
            h("span", { title: model.id }, model.id), badges(model),
          ])) : h("p", row.models.length ? "尚未启用模型" : "尚未获取模型列表")),
        h("div", { class: "bottom" }, [
          h("span", isMcp.value ? "已配置演示密钥" : "已启用 " + enabled.length + " 个模型"),
          h("button", { class: "text", onClick: openModels }, [
            isMcp.value ? "管理供应商" : row.models.length ? "管理模型" : "获取模型列表", icon("right", 15),
          ]),
        ]),
      ]);
    }
    function fields(row: Connection) {
      const input = (label: string, key: "name" | "url", placeholder: string) =>
        h("label", { class: "field" }, [label, h("input", {
          value: row[key], placeholder, autocomplete: "off", maxlength: key === "name" ? 60 : 500,
          onInput(event: Event) {
            row[key] = (event.target as HTMLInputElement).value;
            if (key === "url") {
              row.entryId = "";
              clearModels(row);
            }
            error.value = "";
          },
        })]);
      const name = input("供应商名称", "name", "输入名称");
      if (isMcp.value) return name;
      const { entries, defaultEntryId } = row.preset;
      const entry = selectedEntry(row);
      return [
        h("div", { class: "identity" }, [
          logo(row.preset.icon ?? row.preset.id), h("h3", row.name || row.preset.name),
          h("button", { class: "text details", "aria-expanded": expanded.value,
            onClick: () => { expanded.value = !expanded.value; } }, ["高级设置", icon("down", 15)]),
        ]),
        (entries.length > 1 || (!entry && entries.length === 1)) &&
          h("label", { class: "field entry" }, ["服务入口", h("select", {
            value: row.entryId, onChange: (e: Event) => changeEntry(row, e.target as HTMLSelectElement),
          }, [
            !entry && h("option", { value: "", disabled: true }, "自定义地址或协议"),
            ...entries.map(item => h("option", { key: item.id, value: item.id },
              entryLabel(item) + (item.id === defaultEntryId && item.label !== "默认" ? " · 默认" : ""))),
          ])]),
        expanded.value ? h("div", { class: "config" }, [name,
          h("label", { class: "field" }, ["接口格式", h("select", { value: row.format,
            onChange: (e: Event) => {
              row.format = (e.target as HTMLSelectElement).value as Format;
              row.entryId = "";
              clearModels(row);
            } },
          Object.entries(formats).map(([key, value]) => h("option", { value: key }, value)))]),
          input("接口地址", "url", "https://example.com/v1"),
        ]) : h("div", { class: "preview", "aria-live": "polite" }, [
          h("code", row.url || "尚未填写接口地址"), h("span", formats[row.format]),
        ]),
        entry?.note && h("p", { class: "entry-note" }, entry.note),
      ];
    }
    function models(row: Connection) {
      const count = row.models.length;
      const filter = query.value.trim().toLowerCase();
      const visible = row.models.filter(model => model.id.toLowerCase().includes(filter));
      const all = visible.length > 0 && visible.every(model => model.enabled);
      const matched = row.models.filter(model => model.profile).length;
      return h("div", { class: "discovery" }, [
        h("div", { class: "between" }, [
          h("h3", count ? "模型列表 · 已选 " + selected.value + "/" + count : "模型列表"),
          button(pending.value ? "正在获取…" : count ? "重新获取" : "获取模型列表", fetchModels,
            count || pending.value ? "refresh" : "fetch", count ? "text" : "primary", pending.value),
        ]),
        count > 0 ? [
          h("p", { role: "status" }, "已自动匹配 " + matched + " 个模型的能力" + (matched < count ? "，其余可照常启用" : "")),
          h("div", { class: "between filter" }, [
            h("input", { type: "search", "aria-label": "搜索模型", placeholder: "搜索模型", value: query.value,
              onInput: (e: Event) => { query.value = (e.target as HTMLInputElement).value; } }),
            button((all ? "取消全选" : "全选") + (filter ? "搜索结果" : ""),
              () => { visible.forEach(model => { model.enabled = !all; }); }, undefined, "text", !visible.length),
          ]),
          !visible.length && h("p", { role: "status" }, "没有符合条件的模型。"),
          visible.length > 0 && h("div", { class: "list" }, visible.map(model =>
            h("label", { class: "model", key: model.id }, [
              h("input", { type: "checkbox", checked: model.enabled, "aria-label": model.id,
                onChange: () => { model.enabled = !model.enabled; } }),
              h("span", { title: model.id }, model.id), badges(model),
            ]))),
        ] : h("p", { role: "status" }, pending.value ? "正在匹配模型能力…" : "获取后可选择要启用的模型，也可以先保存供应商。"),
      ]);
    }
    function editor() {
      const row = draft.value;
      return h("section", { class: "editor" }, [
        h("fieldset", {}, [
          fields(row),
          error.value && h("p", { role: "alert" }, error.value),
          h("p", { class: "credential" }, [icon("key", 15), "已填入演示密钥，不会向供应商发送请求。"]),
          !isMcp.value && h("fieldset", { disabled: pending.value }, [models(row)]),
        ]),
      ]);
    }
    function modal() {
      const reset = screen.value === "reset";
      const replacing = screen.value === "replace";
      const asking = reset || replacing || screen.value === "remove";
      const creating = editing.value < 0;
      const back = screen.value === "editor" && creating && !isMcp.value;
      const title = replacing ? "替换自定义设置？" : reset ? "重置演示？" : asking ? "移除供应商？" : screen.value === "picker" ? "添加模型供应商"
        : (creating ? "配置" : "管理") + tabs[tab.value];
      const cancel = () => {
        replacement.value = undefined;
        if (screen.value === "remove" || replacing) show("editor");
        else close();
      };
      return h("dialog", { ref: dialog, "aria-labelledby": "heading", onCancel(e: Event) { e.preventDefault(); cancel(); } }, [
        h("div", { class: "heading" }, [
          back && tool("返回选择供应商", () => show("picker"), "back"),
          h("h2", { id: "heading", tabindex: -1 }, title), tool("关闭", cancel, "close"),
        ]),
        replacing && replacement.value ? h("section", [
          h("p", "切换到「" + entryLabel(replacement.value) + "」将替换手动设置的地址和协议，并清空当前模型选择。"),
          h("p", { class: "preview" }, replacement.value.baseUrl),
        ]) : asking ? h("section", [h("p", reset ? "所有演示配置都将清空。" : "将移除「" + current.value[editing.value]?.name + "」及其演示配置。")])
          : screen.value === "picker" ? picker(p => edit(p ?? custom)) : editor(),
        screen.value !== "picker" && h("footer", [
          !asking && !creating && button("移除", () => show("remove"), "trash", "remove", pending.value),
          button("取消", cancel, undefined, "cancel"),
          replacing ? button("确认替换", confirm, undefined, "primary") : asking ? button(reset ? "确认重置" : "确认移除", confirm, undefined, "danger")
            : button("保存", save, undefined, isMcp.value || draft.value.models.length ? "primary" : "", pending.value),
        ]),
      ]);
    }
    return () => h("div", { class: "app", "data-ghrah-color-mode": mode.value || undefined }, [
      pageHeader(), h("main", { class: "connections" }, [
        navigation(),
        h("div", { role: "tabpanel", id: "providers", "aria-labelledby": tab.value }, [
          current.value.length ? h("div", { key: "cards", class: "cards" }, [
            ...current.value.map(card), button("添加供应商", add, "plus", "add-card"),
          ]) : empty(),
        ]),
        modal(),
      ]),
      notice.value && h("div", { class: "toast", role: "status" }, [icon("check"), notice.value]),
    ]);
  },
}).mount("#app");
