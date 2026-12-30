import { readDraft, type RecoveryScope } from "./recovery.ts";
import type { ObserverHost } from "@ghrah/observer-web/host";
import type { PropType } from "vue";
import { defineComponent, h, nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { configApi } from "./client.ts";
import McpSettings from "./mcp-settings.ts";
import { icon } from "./art.ts";
import ProviderSettings from "./provider-settings.ts";
import ModelSettings from "./model-settings.ts";
import providerCss from "./provider.css";
import { connectionsStyles } from "./styles.ts";

const styles = connectionsStyles + `
.connections .provider-ui {
  --line: var(--ghrah-ui-border-width, 1px) solid var(--connections-border);
  --muted: var(--connections-muted);
  * { box-sizing: border-box }
  h2, h3, p { margin: 0 }
  .save-error { flex: none; padding: .5rem 1rem; color: var(--ghrah-ui-color-danger); }
  .reload { align-self: end; margin-block: var(--ghrah-ui-space-2); }
  > p[role=status] { margin-bottom: var(--ghrah-ui-space-2); }
  ${providerCss}
}
.connections .connections-nav > button { display: inline-flex; align-items: center; gap: .5rem }
.connections .connections-nav > .advanced { margin-inline-start: auto; font-size: var(--ghrah-ui-font-size-secondary) }
.provider-ui { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.provider-ui .empty { flex: 1; min-height: 15rem; }
.provider-ui .list { max-height: 38dvh; overflow-y: auto; }
.provider-ui .field { overflow-wrap: anywhere }
.provider-ui .field :is(input,select) { min-width: 0 }
.provider-ui .editor .field { margin-top: var(--ghrah-ui-space-2) }
.provider-ui .editor .config .field { margin-top: 0 }
.provider-ui .editor .config .wide { grid-column: 1 / -1 }
.provider-ui .list .model > span { min-width: 0 }
.provider-ui .filter { flex-wrap: wrap }
.provider-ui .filter input { min-width: 6rem }
.provider-ui .editor .clear { display: flex; align-items: center; gap: .5rem; margin-top: .5rem }
.provider-ui .bottom { flex-wrap: wrap }
.provider-ui .identity > h3 { flex: 1 }
.provider-ui .summary { max-height: 12rem; overflow: auto }
`;

export default defineComponent({
  inheritAttrs: false,
  props: {
    host: { type: Object as PropType<ObserverHost>, required: true },
    scope: { type: Object as PropType<RecoveryScope> },
  },
  setup(props) {
    const cached = props.scope?.getDraft?.();
    const saved = readDraft(cached);
    const blocked = ref(cached && !saved ? "上次操作结果未明，请手动核对配置。系统没有重发操作。" : "");
    const active = ref<"model" | "mcp">(saved?.view === "mcp" ? "mcp" : "model");
    const advanced = ref(saved?.view === "advanced");
    const requested = ref<typeof active.value | null>(null);
    const pending = ref(!!saved);
    const dirty = ref(!!saved);
    const mcpAvailable = ref(true);
    const lifetime = new AbortController();
    const stayButton = ref<HTMLButtonElement | null>(null);
    let previousFocus: HTMLElement | null = null;
    const scope: RecoveryScope = {
      resume: saved,
      unavailable() { blocked.value = "原配置已变化或暂不可用，未套用草稿。请核对后再决定是否放弃。"; },
      setDraft: props.scope?.setDraft && ((value) => {
        if (lifetime.signal.aborted) return;
        dirty.value = true;
        props.scope?.setDraft?.(value);
      }),
      setDirty(value) { dirty.value = value; props.scope?.setDirty(value); },
      setPending(value) {
        pending.value = value;
        // 恢复只读核验中再次掉线时，仍由原草稿阻止退出。
        if (!scope.resume) props.scope?.setPending(value);
      },
    };

    function reset() {
      scope.resume = undefined;
      scope.setDirty(false);
      scope.setPending(false);
      blocked.value = "";
    }

    function change(next: typeof active.value) {
      if (pending.value || active.value === next) return;
      if (!dirty.value) {
        active.value = next;
        return;
      }
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      requested.value = next;
      void nextTick(() => stayButton.value?.focus());
    }

    onMounted(() => {
      void configApi(props.host).call<{ browser_actions?: string[] }>("status", {}, lifetime.signal).then((status) => {
        if (!lifetime.signal.aborted && status.browser_actions) {
          mcpAvailable.value = status.browser_actions.some((action) => action.startsWith("mcp_"));
        }
      }, () => {
        // 各设置页显示其连接状态。
      });
    });
    onBeforeUnmount(() => {
      lifetime.abort();
      if (!props.scope?.getDraft) reset();
    });

    return () => blocked.value ? h("section", { role: "alert" }, [
      h("p", blocked.value),
      scope.resume && h("button", { type: "button", onClick: () => { pending.value = true; blocked.value = ""; } }, "重试读取"),
      h("button", { type: "button", onClick: reset }, scope.resume ? "放弃草稿" : "我会自行核对"),
    ]) : h("div", { class: "connections" }, [
      h("style", styles),
      h("p", { class: "connections-note" }, "模型和 MCP 连接保存在本机的 Agentconf 数据库中，所有项目共用。"),
      h("div", { class: "connections-nav", inert: requested.value !== null }, [
        h("div", { class: "connections-nav", role: "tablist", "aria-label": "连接类型" },
          (["model", "mcp"] as const).map((name) => h("button", {
            key: name, type: "button", role: "tab", "aria-selected": active.value === name,
            disabled: pending.value || (name === "mcp" && !mcpAvailable.value), onClick: () => change(name),
          }, [icon(name === "model" ? "cube" : "plug"), name === "model" ? "模型供应商" : "MCP 供应商"]))),
        active.value === "model" && h("button", {
          type: "button", class: "advanced", disabled: pending.value || dirty.value,
          onClick: () => { advanced.value = !advanced.value; },
        }, advanced.value ? "返回供应商" : "高级管理"),
      ]),
      h(active.value === "model" ? advanced.value ? ModelSettings : ProviderSettings : McpSettings, {
        key: active.value, host: props.host, scope, suspended: requested.value !== null,
      }),
      requested.value && h("section", {
        role: "alertdialog", "aria-label": "未保存的连接更改", class: "connections-switch-confirm",
      }, [
        h("p", "切换连接类型会放弃未保存的更改。"),
        h("button", { ref: stayButton, type: "button", onClick: () => {
          requested.value = null;
          void nextTick(() => previousFocus?.focus());
        } }, "继续编辑"),
        h("button", { type: "button", onClick: () => {
          reset();
          if (requested.value) active.value = requested.value;
          requested.value = null;
        } }, "放弃更改"),
      ]),
    ]);
  },
});
