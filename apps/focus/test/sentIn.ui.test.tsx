// @vitest-environment happy-dom
// "Focus on this": something another app sent becomes the intention, Start is next, and the block leads back to it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const reload = async () => { act(() => render(null, root)); await mount(); };
const find = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text) || x.getAttribute("aria-label") === text);
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
const input = () => { const i = root.querySelector<HTMLInputElement>("label.intention input"); if (!i) throw new Error("no intention"); return i; };
const type = async (text: string) => { await act(async () => { input().value = text; input().dispatchEvent(new Event("input", { bubbles: true })); }); await flush(); };
const line = () => root.querySelector<HTMLElement>(".from-open");
const back = { view: "main", params: { noteId: "n_1" } };
const shared = { intent: "share.text", from: "dev.mini.notes", data: { title: "Launch plan", text: "Ship it", back } };
const handOver = async (p: Record<string, unknown> = shared, initial = false) => { await act(async () => { await host.hand(p, { initial, resume: false }); }); await flush(); };

beforeEach(() => { host.reset(); host.state.apps = [{ id: "dev.mini.notes", name: "Notes", enabled: true }]; host.state.actor = { kind: "app", appId: "dev.mini.focus" }; root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("fills in the intention, puts focus on Start, and starts nothing by itself", async () => {
  await mount();
  await handOver();
  expect(input().value).toBe("Launch plan");
  expect(line()?.textContent).toBe("From Notes");
  expect(document.activeElement?.textContent).toMatch(/^Start \d+m focus$/);
  expect(host.callsTo("focus.session.start.v1")).toEqual([]);
});

it("while the block runs, after a reload, and when it ends, one line opens the thing again", async () => {
  await mount();
  await handOver(shared, true);
  await press("Start");
  expect(line()?.textContent).toBe("From Notes");
  await press("From Notes");
  expect(host.state.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } }]);
  await reload();
  // The view's params came back with the reload: the block is on, so nothing is waiting for the next one.
  await handOver(shared, true);
  expect(root.querySelector("h2.intent")?.textContent).toBe("Launch plan");
  expect(line()?.textContent).toBe("From Notes");
  expect(root.textContent).not.toContain("ready for your next block");
  await press("Finish early");
  expect(root.querySelectorAll(".from-open")).toHaveLength(1);
  await reload();
  await handOver(shared, true);
  expect(input().value).toBe("");
  expect(root.querySelectorAll(".from-open")).toHaveLength(1);
  await press("From Notes");
  expect(host.state.opened).toHaveLength(2);
  // A recipe being recorded keeps the step, not where this one came from.
  expect(host.state.did).toEqual([{ name: "focus.session.start.v1", input: { title: "Launch plan", minutes: 25 } }]);
});

it("a reload before Start brings it back, and one that was cleared stays cleared", async () => {
  await mount();
  await handOver(shared, true);
  await reload();
  await handOver(shared, true);
  expect(input().value).toBe("Launch plan");
  await type("Launch plan, part 1");
  expect(line()?.textContent).toBe("From Notes: Launch plan");
  await type("");
  expect(line()).toBeNull();
  await reload();
  await handOver(shared, true);
  expect(input().value).toBe("");
});

it("the line can be left out, and the block then says nothing of it", async () => {
  await mount();
  await handOver();
  await press("Leave out where it came from");
  expect(line()).toBeNull();
  expect(input().value).toBe("Launch plan");
  expect(document.activeElement).toBe(input());
  await press("Start");
  expect(line()).toBeNull();
});

it("while another block runs it waits for the next one and says so", async () => {
  await mount();
  await type("Write spec");
  await press("Start");
  await handOver();
  expect(root.querySelector("h2.intent")?.textContent).toBe("Write spec");
  expect(root.textContent).toContain("“Launch plan” is ready for your next block.");
  await press("Finish early");
  expect(input().value).toBe("Launch plan");
  expect(line()?.textContent).toBe("From Notes");
});

it("an app that is not here is named and not opened, and a page opens as a page", async () => {
  await mount();
  await handOver({ ...shared, from: "com.acme.planner" });
  expect(line()?.tagName).toBe("SPAN");
  expect(line()?.textContent).toBe("From Planner");
  await handOver({ intent: "share.url", from: "dev.mini.browser", data: { url: "https://example.com/launch", title: "Launch week" } });
  await press("From Browser");
  expect(host.state.sent).toEqual([{ intent: "open.url", data: { url: "https://example.com/launch" } }]);
});

it("another way of choosing what to do lets go of it", async () => {
  await mount();
  await type("Spec");
  await press("Start");
  await press("Finish early");
  await handOver();
  await press("Set up Spec again");
  expect(input().value).toBe("Spec");
  expect(line()).toBeNull();
});

const small = () => [...root.querySelectorAll<HTMLElement>(".from-line.small .from-open")];
it("a recent block keeps where it came from, and Again brings it back with the title", async () => {
  await mount();
  await handOver();
  await press("Start");
  await press("Finish early");
  await type("");
  await type("Something else");
  await press("Start");
  await press("Finish early");
  expect(small().map((x) => x.textContent)).toEqual(["From Notes"]);
  await act(async () => { small()[0]?.click(); });
  expect(host.state.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } }]);
  await press("Set up Launch plan again");
  expect(input().value).toBe("Launch plan");
  expect(root.querySelector(".intention + .from-line, .from-line:not(.small)")?.textContent).toContain("From Notes");
  await press("Start");
  expect(line()?.textContent).toBe("From Notes");
  // Another app, or an agent, that asks for the digest is not told.
  host.state.actor = { kind: "app", appId: "dev.mini.checkin" };
  expect(JSON.stringify(await host.mini.call("focus.session.digest.v1", {}))).not.toContain("n_1");
});

it("a block that came from a note offers one line for it, written only on Add", async () => {
  const added: unknown[] = [];
  host.state.actions.set("notes.append.v1", (i) => { added.push(i); if (added.length === 1) throw new Error("That note is gone."); return { id: "n_1", created: false }; });
  await mount();
  await handOver();
  await press("Start");
  expect(find("Add a line to the note")).toBeUndefined();
  await press("Finish early");
  await press("Add a line to the note");
  const field = () => root.querySelector<HTMLInputElement>(".line-note input");
  expect(document.activeElement).toBe(field());
  const write = async (text: string) => { await act(async () => { const f = field(); if (f) { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); } }); await flush(); };
  await write("  Sections 2 and 3  are done ");
  await press("Add");
  expect(root.textContent).toContain("It was not added. That note is gone.");
  expect(field()?.value).toContain("Sections 2");
  await press("Add");
  expect(added).toHaveLength(2);
  expect(added[1]).toEqual({ id: "n_1", text: "Sections 2 and 3 are done", expectedWorkspace: "local:one" });
  expect(root.querySelector(".line-note-said")?.textContent).toBe("Added to the end of the note.");
  expect(document.activeElement?.className).toBe("line-note-said");
});

it("offers no line without Notes, nor for a page", async () => {
  await mount();
  await handOver();
  await press("Start");
  await press("Finish early");
  expect(find("Add a line to the note")).toBeUndefined();
  host.state.actions.set("notes.append.v1", () => ({}));
  await handOver({ intent: "share.url", from: "dev.mini.browser", data: { title: "A page", url: "https://example.com/a" } });
  await press("Start");
  await press("Finish early");
  expect(find("Add a line to the note")).toBeUndefined();
});
