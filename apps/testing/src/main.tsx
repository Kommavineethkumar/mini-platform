import "@mini/kit";
import { mini } from "@mini/sdk";
import { render } from "preact";
import { KEYS } from "./core/store";
import { hostServices } from "./host";
import { Tests } from "./model";
import { App } from "./ui/App";
import "./styles.css";

const root = document.getElementById("app") as HTMLElement;

/** What a link into Tests may ask for: a collection or a request to show, or a request to fill in. Nothing here sends or runs anything. */
function take(m: Tests, params: unknown): void {
  const p = (params && typeof params === "object" ? params : {}) as { text?: unknown; new?: unknown; collection?: unknown; request?: unknown };
  if (typeof p.text === "string" && p.text.trim()) m.draft(p.text.slice(0, 200_000));
  else if (p.new === true || p.new === "true") m.blank();
  else if (typeof p.request === "string") m.show(p.request);
  else if (typeof p.collection === "string" && m.setOf(p.collection)) { m.showRun(p.collection); void m.refreshBooks(); }
}

mini.ready().then(async () => {
  const m = new Tests(hostServices());
  // The request goes to the view a person sees, which may not be the one that was asked.
  mini.handle("testing.request.open.v1", (input: { text?: unknown }) => {
    const text = typeof input?.text === "string" ? input.text.trim() : "";
    if (!text) throw new Error("Give a web address or a curl command to fill in.");
    mini.ui.openView({ view: "main", params: { text: text.slice(0, 200_000) } });
    return { opened: true };
  });
  render(<App m={m} />, root);
  await m.load();
  take(m, mini.view.params);
  // With its Labs switch off the Browser has none to give, and is not asked again each time this view comes back.
  let asked = Date.now();
  void m.loadPages();
  mini.on("command", (c: { name?: string; args?: unknown }) => {
    if (c?.name !== "view.params") return;
    const a = c.args as { params?: unknown } | undefined;
    take(m, a?.params ?? a);
  });
  // The same tests may be open in another window: what is changed there shows here, once for all that one change writes.
  let soon: ReturnType<typeof setTimeout> | undefined;
  mini.on("storage.changed", (e) => {
    const { appId, key = "" } = (e ?? {}) as { appId?: string; key?: string };
    if ((appId && appId !== mini.app.id) || !(key === KEYS.index || key === KEYS.values || key.startsWith(KEYS.set))) return;
    clearTimeout(soon);
    soon = setTimeout(() => void m.follow(), 60);
  });
  // What runs by itself may have a new result while this view is looked at.
  setInterval(() => { if (document.visibilityState !== "hidden" && Object.keys(m.state.watches).length) void m.refreshBooks(); }, 30_000);
  addEventListener("pagehide", () => { void m.flush(); void m.pretend.stop(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") void m.flush(); else { void m.follow(); void m.refreshBooks(); if (m.state.pages || Date.now() - asked > 60_000) { asked = Date.now(); void m.loadPages(); } } });
}, (e: unknown) => {
  const p = document.createElement("p");
  p.className = "boot-error";
  p.textContent = e instanceof Error ? e.message : "Tests could not start. Open it from Mini.";
  root.replaceChildren(p);
});
