// @vitest-environment happy-dom
// The start screen with the keyboard alone: a long list of files is one Tab stop, and the keyboard stays in it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FakeHost } from "./host";

const fx = vi.hoisted(() => ({ host: null as unknown as FakeHost }));
vi.mock("@mini/sdk", () => ({ get mini() { return fx.host.mini; } }));
const { App } = await import("../src/App");
const { forgetPlaces } = await import("../src/api");

const host = new FakeHost();
fx.host = host;
let root: HTMLDivElement;
const wait = (ms = 20) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const key = async (k: string) => { await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await wait(); };
beforeEach(() => {
  host.reset(); forgetPlaces();
  for (let i = 0; i < 12; i++) host.put(`file ${i}.csv`, "a,b\n1,2\n");
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); await wait(1); });

it("the files are one stop for Tab, with the arrows, Home and End between them", async () => {
  await act(async () => { render(<App />, root); });
  await wait();
  const files = () => [...root.querySelectorAll<HTMLElement>(".files-open")], stops = () => [...root.querySelectorAll<HTMLElement>(".files button")].filter((b) => b.tabIndex === 0);
  expect(files().length).toBeGreaterThan(7);
  expect(stops()).toEqual([files()[0]]);
  files()[0]?.focus();
  await key("ArrowDown");
  expect(document.activeElement).toBe(files()[1]);
  expect(stops()).toEqual([files()[1]]);
  await key("End");
  expect(document.activeElement).toBe(files().at(-1));
  await key("Home");
  expect(document.activeElement).toBe(files()[0]);
});
