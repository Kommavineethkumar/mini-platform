import { inShell } from "@mini/kit"; // design tokens and base styles; light and dark follow the shell
import { h, render } from "preact";
import { mini } from "@mini/sdk";
import { DEFAULT_BLUEPRINT, draftOf } from "./core/blueprints";
import { Store, type KvLike } from "./core/persist";
import { App, type Host } from "./ui/App";
import type { FsState } from "./ui/Ship";
import "./styles.css";
import "./stage.css";

const root = document.getElementById("app")!;

/** Is `mini` there? Outside Mini (a plain browser tab) `ready()` never answers, and the studio should still open. */
function connect(): Promise<boolean> {
  return Promise.race([mini.ready().then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 1500))]);
}

async function probe(): Promise<FsState> {
  try { await mini.fs.list("."); return "ready"; } catch (e) {
    const code = (e as { code?: string }).code;
    return code === "invalid_input" ? "no-folder" : "denied";
  }
}

async function boot() {
  const inside = await connect();
  const store = new Store(inside ? (mini.kv as unknown as KvLike) : null);
  let draft = draftOf(DEFAULT_BLUEPRINT);
  try { draft = await store.open(); } catch { /* the studio opens on the first blueprint */ }
  let themeNow: "light" | "dark" = inside && mini.theme === "dark" ? "dark" : document.documentElement.classList.contains("dark") ? "dark" : "light";
  const listeners: Array<(t: "light" | "dark") => void> = [];
  if (inside) mini.on("theme", (t) => { themeNow = t === "dark" ? "dark" : "light"; listeners.forEach((f) => f(themeNow)); });
  const host: Host = {
    store,
    fs: inside ? mini.fs : null,
    fsState: inside ? probe() : Promise.resolve<FsState>("standalone"),
    theme: () => themeNow,
    onTheme: (f) => listeners.push(f),
    setTitle: (t, s) => { if (inside) { try { mini.ui?.setTitle?.(t, s); } catch { /* not hosted */ } } else document.title = s ? `${t} · ${s}` : t; },
    embedded: inShell(),
  };
  render(h(App, { initial: draft, host }), root);
}

boot().catch((e) => { root.textContent = (e as Error).message; });
