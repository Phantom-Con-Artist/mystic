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
const result = await build({
  plugins: [imagePlugin, vue()],
  define: { "process.env.NODE_ENV": '"production"' },
  build: {
    target: "es2020",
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
    ";globalThis.imageSizes=" +
    JSON.stringify(assets.map(({ width, height }) => [width, height])) +
    ";globalThis.framesCSS=" +
    JSON.stringify(frames) +
    ";" +
    "globalThis.mysticRules=" +
    JSON.stringify(rules) +
    ";",
);
