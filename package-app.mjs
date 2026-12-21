import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
if (!args.length || args.length > 2)
  throw Error("Usage: npm run package -- entry.tsx [manifest.json]");
execFileSync(process.execPath, ["build.mjs", ...args], { stdio: "inherit" });
execFileSync("cargo", ["build", "--locked", "--release"], { stdio: "inherit" });
const id = readFileSync("dist/app-id", "utf8");
const dest = path.resolve("target", "apps", id);
const binary = "mystic" + (process.platform === "win32" ? ".exe" : "");
mkdirSync(dest, { recursive: true });
copyFileSync(
  path.join(process.env.CARGO_TARGET_DIR || "target", "release", binary),
  path.join(dest, binary),
);
for (const file of ["OFL.txt", "LICENSE-APACHE", "LICENSE-MIT"])
  copyFileSync(file, path.join(dest, file));
console.log("Local application built in " + dest);
