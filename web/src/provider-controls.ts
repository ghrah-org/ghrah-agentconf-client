// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { h } from "vue";
import { icon, logo } from "./art.ts";
import { providers, type Preset } from "./catalog.ts";

export function button(label: string, action: () => void, glyph?: Parameters<typeof icon>[0], style = "", disabled = false) {
  return h("button", { type: "button", class: style, onClick: action, disabled }, [glyph && icon(glyph), label]);
}
export function tool(label: string, action: () => void, glyph: Parameters<typeof icon>[0]) {
  return h("button", { type: "button", class: "tool", title: label, "aria-label": label, onClick: action }, [icon(glyph)]);
}

export function picker(edit: (preset?: Preset) => void) {
  return h("section", { class: "picker" }, [
    h("div", { class: "options" }, providers.map(p => h("button", {
      key: p.id, "aria-label": p.name, onClick: () => edit(p),
    }, [logo(p.icon ?? p.id), h("span", p.name), icon("right", 16)]))),
    button("自定义供应商", () => edit(), "plus", "custom"),
    h("p", { class: "credits" }, "图标来自 Lobe Icons（MIT）。各商标均为其所有者的资产。"),
  ]);
}
