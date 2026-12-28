// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0
import { build, type BuildOptions } from "esbuild";
import { providers } from "./src/catalog.ts";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const web = new URL("./", import.meta.url);
const read = (path: string) => readFile(new URL(path, web), "utf8");

// 仅生成目录中用到的静态导入，优先彩色图标。未收录的品牌由视图显示通用图标。
const iconFiles = new Set(await readdir(new URL("node_modules/@lobehub/icons-static-svg/icons/", web)));
const keys = new Set(providers.map(p => p.icon ?? p.id));
const imports = [...keys].flatMap(key => {
  const file = [key + "-color.svg", key + ".svg"].find(name => iconFiles.has(name));
  return file ? [`export { default as "${key}" } from "@lobehub/icons-static-svg/icons/${file}";`] : [];
});

// 正式入口与离线预览采用同一套静态资源处理，仅为实际打入产物的图标附加声明。
export async function bundle(entry: string, options: BuildOptions) {
  const { outputFiles, metafile } = await build({
    plugins: [{
      name: "provider-icons",
      setup(build) {
        build.onResolve({ filter: /^agentconf:provider-icons$/ }, () => ({ path: "icons", namespace: "catalog" }));
        build.onLoad({ filter: /.*/, namespace: "catalog" }, () => ({
          contents: imports.join("\n") + "\nexport {};", resolveDir: import.meta.dirname,
        }));
      },
    }],
    ...options, absWorkingDir: fileURLToPath(web), entryPoints: [entry], bundle: true,
    treeShaking: true, loader: { ".svg": "dataurl", ".css": "text" }, target: "es2022", write: false, metafile: true,
  });
  const icons = Object.values(metafile.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs).filter(([path, data]) =>
      path.includes("@lobehub/icons-static-svg/icons/") && data.bytesInOutput > 0));
  let js = outputFiles[0].text;
  if (icons.length) {
    const { version } = JSON.parse(await read("node_modules/@lobehub/icons-static-svg/package.json"));
    const license = await read("third_party/lobe-icons/LICENSE");
    js += `\n/*! Lobe Icons (@lobehub/icons-static-svg@${version}) https://github.com/lobehub/lobe-icons
所有商标、品牌名称和标志均为各自商标所有者的资产，仅用于识别相关供应商和产品。
${license}*/\n`;
    console.log("已内联图标", icons.map(([path]) => path.split("/").pop()).join("、"));
  }
  return js;
}

if (import.meta.main) {
  const js = await bundle("src/connections.ts", {
    format: "esm", alias: { vue: "/shell/vue.js" }, external: ["/shell/vue.js"],
  });
  await mkdir(new URL("dist/", web), { recursive: true });
  await writeFile(new URL("dist/connections.js", web), js);
}
