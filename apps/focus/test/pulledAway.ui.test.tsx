// @vitest-environment happy-dom
// What pulled you away: the chips under a paused timer, what is kept and where it is not, the block's line and the week.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const at = (d: number, h: number, m = 0) => new Date(2026, 5, d, h, m).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 6; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text) && !b.closest("[hidden]"));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const chips = () => [...root.querySelectorAll(".away .mini-chip")].map((c) => c.textContent);
const kept = () => (host.store().get("focus.pauses") as { list: { reason?: string; words?: string }[] } | undefined)?.list;
const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

beforeEach(() => { host.reset(); vi.useFakeTimers({ toFake: ["Date"], now: at(3, 10) }); root = document.createElement("div"); document.body.append(root); host.state.settings = { labsPulledAway: true }; });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

it("off, asks nothing and keeps nothing", async () => {
  host.state.settings = {};
  await mount(); await press("Start 25m"); later(5); await press("Pause");
  expect(root.querySelector(".away")).toBeNull();
  expect(kept()).toBeUndefined();
});

it("asks once paused, keeps one press, and the finished block says it", async () => {
  await mount(); await press("Start 25m");
  expect(root.querySelector(".away")).toBeNull();
  later(5); await press("Pause");
  expect(chips()).toEqual(["Someone asked", "A message", "A thought", "A break", "Something else"]);
  expect(root.querySelector(".cta")?.textContent).toBe("Resume");
  await press("A message");
  expect(kept()).toMatchObject([{ reason: "message", at: at(3, 10, 5) }]);
  expect(document.activeElement?.textContent).toBe("A message");
  later(2); await press("Resume"); later(5); await press("Pause"); await press("Someone asked"); later(2); await press("Resume");
  later(5); await press("Finish early");
  expect(root.querySelector(".done-row")?.parentElement?.textContent).toContain("Paused twice: a message, someone asked");
  // Other apps read this record, and it says nothing of the pauses.
  const { digests } = await host.mini.call("focus.digest.list.v1", {}) as { digests: object[] };
  expect(JSON.stringify(digests)).not.toMatch(/pause|message|asked/i);
});

it("is fine to ignore: the pause still counts", async () => {
  await mount(); await press("Start 25m"); later(5); await press("Pause"); later(2); await press("Resume"); later(1); await press("Finish early");
  expect(root.textContent).toContain("Paused once");
  expect(kept()?.[0]?.reason).toBeUndefined();
});

it("takes the person's own words, and offers them the next time", async () => {
  await mount(); await press("Start 25m"); later(5); await press("Pause"); await press("Something else");
  const input = root.querySelector<HTMLInputElement>(".away input");
  expect(document.activeElement).toBe(input);
  await act(async () => { if (input) { input.value = "Phone call"; input.dispatchEvent(new Event("input", { bubbles: true })); } });
  await press("Keep");
  expect(kept()).toMatchObject([{ reason: "other", words: "Phone call" }]);
  expect(document.activeElement?.textContent).toBe("Phone call");
  later(2); await press("Resume"); later(5); await press("Pause");
  expect(chips()).toContain("Phone call");
  await press("Phone call"); await press("Phone call");
  expect(kept()?.[1]).not.toHaveProperty("reason");
});

it("a thought opens the field to park it, which waits until then", async () => {
  host.state.settings = { labsPulledAway: true, labsParkThought: true };
  await mount(); await press("Start 25m");
  expect(root.querySelector(".park")).not.toBeNull();
  later(5); await press("Pause");
  expect(root.querySelector(".park")).toBeNull();
  await press("A thought");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Park a thought");
  later(2); await press("Resume");
  expect(root.querySelector(".park")).not.toBeNull();
  // The next pause leaves the keyboard on its button, also with a line half written.
  await act(async () => { const i = root.querySelector<HTMLInputElement>(".park input"); if (i) { i.value = "Call"; i.dispatchEvent(new Event("input", { bubbles: true })); } });
  later(5); await press("Pause");
  expect(root.querySelector<HTMLInputElement>(".park input")?.value).toBe("Call");
  expect(document.activeElement?.textContent).toBe("Resume");
});

it("a pause made elsewhere, or before the switch was on, is asked about too", async () => {
  host.state.settings = {};
  await mount(); await press("Start 25m"); later(5); await press("Pause");
  await act(async () => host.setLab("labsPulledAway", true)); await flush();
  expect(kept()).toHaveLength(1);
  await press("A break");
  expect(kept()).toMatchObject([{ reason: "break" }]);
});

it("the week says its pauses from five up, and copies them", async () => {
  const pause = (d: number, h: number, reason?: string) => ({ block: "x", end: `${d}-${h}`, at: at(d, h), ...(reason ? { reason } : {}) });
  const list = [pause(1, 14, "message"), pause(1, 15, "message"), pause(2, 14, "message"), pause(2, 15, "asked")];
  const iso = new Date(at(2, 9)).toISOString();
  host.store().set("focus.digests", [{ id: iso, title: "Spec", startedAt: iso, completedAt: iso, plannedMin: 25, focusedMin: 25, summary: "" }]);
  host.store().set("focus.pauses", { list, own: [] });
  let copied = "";
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async (t: string) => { copied = t; } } });
  await mount(); await press("Where your time went");
  expect(root.querySelector(".away-week")).toBeNull();
  host.store().set("focus.pauses", { list: [...list, pause(3, 9)], own: [] });
  await act(async () => host.emit("storage.changed", { appId: "dev.mini.focus", workspace: "local:one", key: "focus.pauses" })); await flush();
  expect(root.querySelector(".away-week")?.textContent).toMatch(/^Paused 5 times this week, 3 of them for messages, mostly between 2 and 4\sPM\./);
  expect(root.querySelector(".away-counts")?.textContent).toBe("A message 3 · Someone asked 1 · Not said 1");
  await press("Copy as text");
  expect(copied).toMatch(/Spec: 25 min · 1 block\n\nPaused 5 times this week.*\nA message 3 · Someone asked 1 · Not said 1$/);
  vi.unstubAllGlobals();
});

it("says so when an answer could not be kept", async () => {
  await mount(); await press("Start 25m"); later(5); await press("Pause");
  host.state.failKeys = /pauses/;
  await press("A message");
  expect(root.querySelector(".away [role=alert]")?.textContent).toContain("could not be kept");
});
