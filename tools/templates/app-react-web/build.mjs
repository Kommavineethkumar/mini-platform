// Builds dist/, the folder that becomes the app: the screen in ui/ and the worker.
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/ui", { recursive: true });
await build({ entryPoints: ["src/main.tsx"], bundle: true, minify: true, format: "esm", target: "es2022", jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' }, outfile: "dist/ui/main.js" });
await build({ entryPoints: ["src/worker.ts"], bundle: true, format: "esm", target: "es2022", outfile: "dist/worker.js" });
cpSync("index.html", "dist/ui/index.html");
cpSync("src/style.css", "dist/ui/style.css");
for (const f of ["manifest.json", "icon.svg"]) cpSync(f, `dist/${f}`);
console.log("Built dist/");
