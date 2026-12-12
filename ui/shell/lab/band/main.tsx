// A page that renders the real shell frame without a host, for src/frame/browserBand.browser.mjs: it sets a layout and a Browser toolbar
// state through the real stores and answers the band's commands like the app would. Not part of the shipped bundle (index.html is the only entry).
import { render } from "preact";
import "@mini/kit";
import "../../src/styles.css";
import "../../src/sidebar.css";
import { bootstrap } from "../../src/api/client";
import { Frame } from "../../src/frame/Frame";
import * as store from "../../src/state/store";
import * as toolbar from "../../src/state/toolbar";
import { parseToolbarState } from "@mini/types/toolbar";

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, category: "tool", capabilities: [], entry: { ui: "index.html" }, views: [{ id: "main", title: name, slots: ["pane"] }], actions: [] } });
await bootstrap();
store.apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes")] as never;
(window as any).__lab = { store, toolbar, parseToolbarState };
render(<Frame />, document.getElementById("root")!);

import { registerFrame } from "../../src/frame/bridge";
/** A stand-in for the Browser's frame: answers the band's commands like the app would. */
(window as any).__lab.fake = (id: string, handle: (name: string, args: any) => unknown) => {
  const win: any = { postMessage(m: any) { if (m.type === "command") setTimeout(() => { const ev = new MessageEvent("message", { data: { mini: 1, type: "commandResult", re: m.id, output: handle(m.name, m.args) }, origin: "null" }); Object.defineProperty(ev, "source", { value: win }); window.dispatchEvent(ev); }, 0); } };
  registerFrame({ itemId: id, appId: "dev.mini.browser", win, hostOrigin: "", handler: () => {} });
};
