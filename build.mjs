import path from "node:path";
import { compile } from "./css.mjs";
import { writeFileSync, readFileSync } from "node:fs";
import { build } from "vite";
import vue from "@vitejs/plugin-vue";
import sharp from "sharp";
const assets = [];
const imagePlugin = {
  name: "mystic-images",
  enforce: "pre",
  async load(id) {
    if (!/\.(png|webp|jpe?g|svg)(\?url)?$/i.test(id)) return;
    const file = id.split("?")[0],
      svg = /\.svg$/i.test(file);
    const src = sharp(file, {
      density: svg ? 144 : 72,
      limitInputPixels: 16777216,
    });
    const { width, height } = await src.metadata();
    if (!width || !height) throw new Error("Missing dimensions: " + file);
    const data = svg ? readFileSync(file) : await src.png().toBuffer();
    const index =
      assets.push({
        data,
        svg,
        width: width / (svg ? 2 : 1),
        height: height / (svg ? 2 : 1),
      }) - 1;
    return 'export default "asset:' + index + '"';
  },
};
const entry = process.argv[2] || "examples/react.tsx";
const config = process.argv[3]
  ? JSON.parse(readFileSync(process.argv[3], "utf8"))
  : {};
const id =
  config.id || "app." + path.basename(entry).replace(/[^a-zA-Z0-9_.-]/g, "-");
if (
  !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}$/.test(id) ||
  id.endsWith(".") ||
  /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(id)
)
  throw Error("Invalid app id");
const origins = (config.origins || []).map((value) => {
  const u = new URL(value);
  if (
    !["https:", "http:", "ws:", "wss:"].includes(u.protocol) ||
    u.href !== u.origin + "/"
  )
    throw Error("Expected an HTTP(S) or WS(S) origin");
  return u.origin;
});
const base = new URL(config.base || "https://mystic.invalid/");
if (
  !["http:", "https:"].includes(base.protocol) ||
  base.username ||
  base.password
)
  throw Error("Invalid HTTP(S) application base");
for (const key of ["title", "root"])
  if (config[key] != null && typeof config[key] !== "string")
    throw Error("Invalid " + key);
for (const [key, min] of [
  ["width", 240],
  ["height", 180],
])
  if (
    config[key] != null &&
    (!Number.isInteger(config[key]) || config[key] < min || config[key] > 4096)
  )
    throw Error("Invalid " + key);
const app = {
  id,
  base: base.href,
  root: config.root || "app",
  title: config.title || "Mystic",
  width: config.width,
  height: config.height,
};
const result = await build({
  plugins: [imagePlugin, vue()],
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    target: "es2020",
    rollupOptions: { output: { inlineDynamicImports: true } },
    cssMinify: false,
    lib: { entry, name: "App", formats: ["iife"], fileName: () => "app.js" },
  },
});
const css = [result]
  .flat()
  .flatMap((r) => r.output)
  .filter((a) => a.fileName.endsWith(".css"))
  .map((a) => a.source)
  .join("\n");
const frames = {};
const rules = compile(css, frames);
const registry = assets.map(({ data, svg }, i) => {
  const name = i + (svg ? ".svg" : ".png");
  writeFileSync("dist/" + name, data);
  return 'include_bytes!("' + name + '") as &[u8]';
});
writeFileSync("dist/images.rs", "&[" + registry.join(",") + "]");
writeFileSync(
  "dist/styles.js",
  "globalThis.hoverSiblings=" +
    /:hover[^{}]*[+~]/.test(css) +
    ";globalThis.externalSelectors=" +
    /[+~][^{}]*\{/.test(css) +
    ";globalThis.structuralSelectors=" +
    /:(nth|first|only|last)-child|:empty/.test(css) +
    ";globalThis.focusWithin=" +
    css.includes(":focus-within") +
    ";globalThis.imageSizes=" +
    JSON.stringify(assets.map(({ width, height }) => [width, height])) +
    ";globalThis.framesCSS=" +
    JSON.stringify(frames) +
    ";" +
    "globalThis.mysticRules=" +
    JSON.stringify(rules) +
    ";",
);

writeFileSync("dist/app-id", id);
writeFileSync("dist/origins", origins.join("\n"));
writeFileSync(
  "dist/config.js",
  "globalThis.appConfig=" + JSON.stringify(app) + ";",
);
await build({
  configFile: false,
  resolve: {
    alias: {
      "idb-internals": path.resolve(
        "node_modules/fake-indexeddb/build/esm/lib",
      ),
    },
  },
  // Write atomically before reporting success. A failed write must still be able
  // to abort the transaction using the engine's own rollback log.
  plugins: [
    {
      name: "mystic-idb-storage",
      enforce: "pre",
      transform(source, id) {
        if (!id.includes("/fake-indexeddb/build/esm/")) return;
        const hook = id.endsWith("/FDBTransaction.js")
          ? [
              "this._markFinished();\n      if (!this.error)",
              'if (!this.error && !globalThis.persistTransaction(this)) return this._abort("QuotaExceededError");',
            ]
          : id.endsWith("/FDBFactory.js")
            ? [
                "databases.delete(name);",
                "if (!globalThis.persistDelete(databases,name)) return cb(new AbortError());",
              ]
            : null;
        if (!hook) return;
        const [marker, insert] = hook;
        if (!source.includes(marker))
          throw Error(
            "Review IndexedDB commit hooks before updating fake-indexeddb",
          );
        return source.replace(marker, insert + "\n" + marker);
      },
    },
  ],
  logLevel: "warn",
  build: {
    emptyOutDir: false,
    target: "es2020",
    lib: {
      entry: "src/platform.js",
      name: "MysticPlatform",
      formats: ["iife"],
      fileName: () => "platform.js",
    },
  },
});
