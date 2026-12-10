// Engine as a lens (Labs) in the shell's top band: the Browser tells the band which engine draws the page (`toolbar.state` `lens`)
// only while its own Labs switch (`labsLens`) is on, and only for a web page. Here the Browser runs as if framed by the shell, so the
// state it publishes is the one the band would get.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { parseToolbarState } from "@mini/types/toolbar";

const posted: Record<string, unknown>[] = [];
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: (m: Record<string, unknown>) => { posted.push(m); } }));
vi.mock("../mini", async (orig) => ({ ...(await orig<typeof import("../mini")>()), standalone: false }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { boot, settings } from "../state";

type Handler = (input: unknown) => unknown;
const handlers = new Map<string, Handler>();
function must<T>(x: T | null | undefined): T {
  if (x == null) throw new Error("expected a value");
  return x;
}
let root: HTMLElement;
let spy: { mockRestore(): void };
let before: typeof settings.value;

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const call = async (name: string, args: unknown) => { await act(async () => { await must(handlers.get(name))(args); await wait(); }); };
const setLens = (on: boolean) => act(async () => { settings.value = { ...before, labsLens: on }; await wait(); });
/** The last toolbar state the Browser published, read the way the shell reads it. */
const last = () => {
  const m = posted.filter((p) => p.type === "toolbar.state" && p.state).at(-1);
  return must(parseToolbarState(must(m).state));
};

beforeEach(async () => {
  posted.length = 0; handlers.clear();
  await init(); await boot({ wipePrivate: false });
  before = settings.value;
  const handle = mini.handle.bind(mini);
  spy = vi.spyOn(mini, "handle").mockImplementation(((name: string, fn: Handler) => { handlers.set(name, fn); return handle(name, fn as Parameters<typeof handle>[1]); }) as typeof mini.handle);
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await wait(60); });
});
afterEach(async () => {
  await act(async () => { settings.value = before; });
  render(null, root); root.remove(); spy.mockRestore(); document.body.innerHTML = "";
});

it("publishes no lens while the switch is off, even on a web page", async () => {
  await setLens(false);
  await call("toolbar.commit", { text: "https://lens-off.example/", row: null, alt: false, meta: false });
  const s = last();
  expect(s.web).toBe(true);
  expect(s.lens).toBeUndefined();
  expect(posted.some((p) => p.type === "toolbar.state" && (p.state as { lens?: unknown } | null)?.lens)).toBe(false);
});

it("publishes the engine for a web page while the switch is on, and drops it again when it goes off", async () => {
  await call("toolbar.commit", { text: "https://lens-on.example/", row: null, alt: false, meta: false });
  await setLens(true);
  const on = must(last().lens);
  expect(on.id).toBe("engine");
  expect(["builtin", "webkit", "chromium"]).toContain(on.kind);
  // The name is in the sentence the band uses as the mark's accessible name and tooltip, so colour is never the only sign.
  expect(on.name.trim()).not.toBe("");
  expect(on.label).toContain(on.name);
  // Only the engine and why it is in use: never the page's title or its address beyond what the state already carries.
  expect(Object.keys(on).sort()).toEqual(["id", "kind", "label", "name", ...(on.site ? ["site"] : [])].sort());
  await setLens(false);
  expect(last().lens).toBeUndefined();
});

it("publishes no lens on a built-in page, with the switch on", async () => {
  await setLens(true);
  await call("toolbar.commit", { text: "mini://history", row: null, alt: false, meta: false });
  const s = last();
  expect(s.web).toBe(false);
  expect(s.lens).toBeUndefined();
});
