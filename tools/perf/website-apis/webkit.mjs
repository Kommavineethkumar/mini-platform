// The page driver of webkit.py as an object: pages({ python }) → { page(name) → { open(url), eval(js) }, clear(), close() }. Needs Xvfb.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
export async function pages({ python = process.env.PYTHON ?? "/usr/bin/python3", display = ":189" } = {}) {
  const screen = spawn("Xvfb", [display, "-screen", "0", "1280x900x24"], { stdio: "ignore" });
  await new Promise((r) => setTimeout(r, 700));
  const p = spawn(python, [fileURLToPath(new URL("webkit.py", import.meta.url))], { env: { ...process.env, DISPLAY: display }, stdio: ["pipe", "pipe", "ignore"] }), waits = new Map();
  let n = 0;
  createInterface({ input: p.stdout }).on("line", (l) => { const m = JSON.parse(l), w = waits.get(m.n); waits.delete(m.n); if ("e" in m) w?.[1](new Error(m.e)); else w?.[0](m.v); });
  const ask = (o) => new Promise((a, b) => { waits.set(++n, [a, b]); p.stdin.write(`${JSON.stringify({ n, ...o })}\n`); });
  return { page: (name) => ({ open: (url) => ask({ page: name, open: url }), eval: (js) => ask({ page: name, eval: js }) }), clear: () => ask({ clear: true }), close: () => { p.stdin.end(); p.kill(); screen.kill(); } };
}
