// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import * as marks from "agentconf:provider-icons";
import { h } from "vue";

const strokes = {
  settings: "M3 6h9m5 0h4M3 12h3m5 0h10M3 18h10m5 0h3 M17 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M11 12a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0M18 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  cube: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10M7.5 4.5l9 5",
  plug: "m15 7 4-4m-1 7 4-4M9 6l10 10M10 7l-3 3a5 5 0 0 0 7 7l3-3M3 21l4-4",
  plus: "M5 12h14M12 5v14", close: "M6 6l12 12M6 18 18 6",
  down: "m6 9 6 6 6-6", right: "m9 6 6 6-6 6", back: "M20 12H4m7-7-7 7 7 7",
  trash: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  refresh: "M3 10a9 9 0 0 1 15.4-4.3L21 9m0-6v6h-6M21 14a9 9 0 0 1-15.4 4.3L3 15m0 6v-6h6",
  check: "m4 12 5 5L20 6",
  fetch: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  flask: "M9 3h6M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8",
  key: "M14 13a5.5 5.5 0 1 0-3-3L3 18v3h4v-3h3v-2ZM16 8h.2",
  edit: "m14 6 4 4M4 20l4-1L21 6l-4-4L4 15Z",
};

export function icon(name: keyof typeof strokes, size = 18) {
  return h("svg", { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true, fill: "none",
    stroke: "currentColor", "stroke-width": 1.8, "stroke-linejoin": "round", "stroke-linecap": "round" },
    [h("path", { d: strokes[name] })]);
}

export function logo(id: string) {
  return h("span", { class: "logo", "aria-hidden": true }, [
    Object.hasOwn(marks, id) ? h("img", { src: marks[id], alt: "" }) : icon(id === "mcp" ? "plug" : "settings"),
  ]);
}
