import { publicPaths, crawlIndex } from "./public-paths.mjs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { resolve } from "node:path";
import { readFileSync } from "node:fs";
// The bundle must never carry a hosted backend URL, a privileged key name or production calibration.
// Built from parts so this guard itself does not match repository scanners.
const hostedMarkers = new RegExp(
  ["supa" + "base\\.co", "service" + "_role", "VITE_" + "SUPA" + "BASE", "production" + "_calibration"].join("|"),
  "i",
);
const manifest = JSON.parse(readFileSync("docs/manifest.json", "utf8"));
const rootGuides = new Set(["../DEPLOY_WITH_CLAUDE.md", "../SECURITY.md"]);
if (new Set(manifest.map(g => g.slug)).size !== manifest.length) throw Error("Duplicate guide slug");
const guides = manifest.map(entry => {
  if ((!rootGuides.has(entry.file) && !/^(?:[A-Z_]+|guides\/[a-z-]+)\.md$/.test(entry.file)) || !/^[a-z-]+$/.test(entry.slug))
    throw Error("Invalid guide entry");
  const source = readFileSync("docs/" + entry.file, "utf8").replaceAll("\r", "").trim();
  // Keep blank lines in fenced snippets. Normalize repository links to manifest names.
  const markdown = rootGuides.has(entry.file) ? source.replaceAll("](docs/", "](") : source;
  const [heading, ...blocks] = markdown.split(/(^\x60\x60\x60[^\n]*\n[\s\S]*?^\x60\x60\x60$)/gm)
    .flatMap((part, i) => i % 2 ? [part] : part.trim().split(/\n\n+/)).filter(Boolean);
  if (!heading.startsWith("# ")) throw Error("Missing guide heading " + entry.file);
  return { ...entry, title: heading.slice(2), blocks };
});
const searchIndex = guides.flatMap(({slug, title, blocks}) => blocks.flatMap((block, i) => {
  if (!block.startsWith("## ")) return [];
  const section = block.slice(3);
  const anchor = section.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const next = blocks[i+1] || "";
  const snippet = /^(#|[|]|```)/.test(next) ? "" : next.split(/(?<=[.!?])\s/)[0].slice(0, 180);
  const words = [...new Set([title, section, snippet].join(" ").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])];
  return [{id:slug+"#"+anchor, title, section, anchor, words, snippet}];
}));
export default defineConfig({
  define: { __GUIDES__: JSON.stringify(guides) },
  root: "selfhost",
  css: { postcss: resolve(".") },
  publicDir: resolve("public"),
  envDir: false,
  plugins: [
    react(),
    {
      name: "release-boundary",
      transformIndexHtml(html) {
        const links = crawlIndex(publicPaths(guides, { SAMPLE_WORKSPACE:"on" }));
        return html.replace("</body>", "<!--crawl-->" + links + "<!--/crawl--></body>");
      },
      generateBundle(_, bundle) {
        this.emitFile({type:"asset", fileName:"docs/search-index.json", source:JSON.stringify(searchIndex)});
        for (const asset of Object.values(bundle)) {
          const body = asset.type === "chunk" ? asset.code : String(asset.source);
          if (hostedMarkers.test(body))
            this.error("Hosted reference in " + asset.fileName);
        }
      },
    },
  ],
  resolve: { alias: { "@": resolve("src") } },
  build: { sourcemap: false, outDir: "../dist-selfhost", emptyOutDir: true },
});
