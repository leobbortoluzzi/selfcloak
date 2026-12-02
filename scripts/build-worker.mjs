import { mkdir, readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

const root = new URL("../", import.meta.url)
let html = await readFile(new URL("dist/index.html", root), "utf8")
const scriptMatch = html.match(
  /<script\s+type="module"[^>]*src="([^"]+)"[^>]*><\/script>/
)
const styleMatch = html.match(
  /<link\s+rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/
)
if (!scriptMatch || !styleMatch)
  throw new Error(
    "Could not find the Vite script and stylesheet in dist/index.html"
  )
const assets = new URL("dist/", root)
const readAsset = (path) =>
  readFile(new URL(path.replace(/^\//, ""), assets), "utf8")
const script = (await readAsset(scriptMatch[1])).replace(
  /<\/script/gi,
  "<\\/script"
)
const style = (await readAsset(styleMatch[1])).replace(
  /<\/style/gi,
  "<\\/style"
)
if (/url\(["']?\/?assets\//.test(style))
  throw new Error("The panel CSS contains assets that were not embedded")
html = html
  .replace(scriptMatch[0], () => `<script type="module">${script}</script>`)
  .replace(styleMatch[0], () => `<style>${style}</style>`)

const result = await build({
  entryPoints: [fileURLToPath(new URL("worker/index.ts", root))],
  bundle: true,
  format: "esm",
  target: "esnext",
  minify: true,
  define: { ADMIN_PANEL_HTML: JSON.stringify(html) },
  write: false,
  metafile: true,
})
if (
  Object.values(result.metafile.outputs).some((output) => output.imports.length)
) {
  throw new Error("Worker has external imports")
}
await mkdir(new URL("worker-dist/", root), { recursive: true })
const path = "worker-dist/_worker.js"
await writeFile(new URL(path, root), result.outputFiles[0].contents)
console.log(`Built ${path} (local only; not deployed)`)
