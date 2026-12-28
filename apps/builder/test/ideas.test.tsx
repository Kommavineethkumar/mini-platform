// @vitest-environment happy-dom
// Ideas from your app (Labs): the asks under a finished turn, read from the app itself.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_UPS } from "../src/core/examples";
import { basicIdeas, type Idea, ideasOn, readApp } from "../src/core/ideas";
import type { Turn } from "../src/core/types";
import { Thread, type ThreadProps } from "../src/ui/Thread";

const ICON = '<svg viewBox="0 0 16 16"><path d="M2 2l12 12"/></svg>';

/** A list app as a first draft often comes out: icon-only delete, a hint in place of a label, nothing kept between visits. */
const ROUGH = `<!doctype html><html><head><style>
:root { --accent: #6d5efc; }
button { border-radius: 10px; }
</style></head><body>
<h1>Groceries</h1>
<form id="add"><input id="item" placeholder="Add an item"><button>Add</button></form>
<ul id="list"></ul>
<script>
const items = [];
function draw() {
  const list = document.getElementById("list");
  list.textContent = "";
  for (const it of items) {
    const li = document.createElement("li");
    li.innerHTML = '<span></span><button class="x">${ICON}</button>';
    li.querySelector("span").textContent = it.name;
    li.querySelector("button").onclick = () => { items.splice(items.indexOf(it), 1); draw(); };
    list.appendChild(li);
  }
}
document.getElementById("add").addEventListener("submit", (e) => { e.preventDefault(); items.push({ name: document.getElementById("item").value }); draw(); });
draw();
</script></body></html>`;

/** The same app with each of those things done. */
const TIDY = `<!doctype html><html><head><style>
:root { --accent: #6d5efc; }
@media (prefers-color-scheme: dark) { :root:not(.light) { --page: #0f0f12; } }
button:focus-visible { outline: 2px solid var(--accent); }
</style>
<script type="application/json" data-mini-tables>{"items":{"one":"item","title":"name","fields":{"name":"text!"}}}</script></head><body>
<h1>Groceries</h1>
<p id="count"></p>
<label for="q">Search</label><input id="q" type="search">
<label>Item <input id="item"></label>
<select aria-label="Order"><option>Newest first</option><option>A–Z</option></select>
<ul id="list"></ul>
<p class="empty">No items yet. Add your first one above.</p>
<button id="undo">Undo</button>
<script>
mini.table("items"); localStorage.setItem("app:widget", "{}");
let items = [];
try { items = JSON.parse(localStorage.getItem("app:items") || "[]"); } catch {}
function draw() {
  const shown = items.filter((i) => i.name.toLowerCase().includes(query)).sort((a, b) => a.name.localeCompare(b.name));
  document.getElementById("count").textContent = \`\${items.length} items\`;
  for (const it of shown) {
    const li = document.createElement("li");
    li.innerHTML = '<button aria-label="Delete">${ICON}</button>';
  }
}
let query = "";
</script></body></html>`;

describe("reading ideas from the app", () => {
  it("is off unless the switch is on", () => {
    expect(ideasOn(undefined)).toBe(false);
    expect(ideasOn(null)).toBe(false);
    expect(ideasOn({ labsIdeas: "yes" })).toBe(false);
    expect(ideasOn({ labsIdeas: true })).toBe(true);
  });

  const ids = (html: string) => basicIdeas(readApp(html)).map((i) => i.id);
  const asks = (html: string) => basicIdeas(readApp(html)).map((i) => i.ask);

  it("puts what makes the app harder to use first, each with a reason about this app", () => {
    const ideas = basicIdeas(readApp(ROUGH));
    expect(ideas.map((i) => i.id)).toEqual(["icon-names", "field-labels", "empty-state", "remember", "search", "count", "undo-delete", "edit", "dark", "focus"]);
    expect(ideas[0]?.why).toBe("1 button shows only an icon, so a screen reader can only say “button”.");
    expect(ideas[1]?.why).toMatch(/^1 field has only a hint/);
    for (const i of ideas) { expect(i.ask).not.toMatch(/[<>{}]/); expect(i.why).not.toBe(""); expect(i.key).toBe(i.id); }
  });

  it("does not offer what the app already does", () => {
    expect(ids(TIDY).filter((id) => id !== "edit" && id !== "save-file")).toEqual([]);
    expect(asks('<input type="search" aria-label="Find"><p>Hi</p>').join()).not.toMatch(/search/i);
  });

  it("leaves the look to Mini in an app Mini dresses, and offers what Mini can do with it", () => {
    const kept = `<style data-mini-style="focus blue regular sans">body{--accent:#0b63ce}</style><style>.row{display:flex}</style><h1>Follow-ups</h1><p>Nothing here yet</p>
<input type="search" aria-label="Search"><label>Due <input type="date"></label><ul id="list"></ul><script>var rows = JSON.parse(localStorage.getItem("app:rows") || "[]"); rows.sort(); /* newest */ var undo; function total() { el.textContent = rows.length; }</script>`;
    expect(ids(kept)).not.toContain("dark");
    expect(ids(kept)).not.toContain("focus");
    expect(ids(kept)).toEqual(expect.arrayContaining(["records", "widget", "reminders"]));
  });

  it("reads comments as nothing", () => {
    expect(ids(`<!-- <button>${ICON}</button> --><p>Hello</p>`)).not.toContain("icon-names");
  });
});

describe("ideas under the latest change", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  const turn = (id: string): Turn => ({ id, at: 1, ask: `ask ${id}`, sha: `sha-${id}`, status: "done", fixes: 0, added: [] });
  const show = (over: Partial<ThreadProps> = {}) => {
    const props: ThreadProps = { turns: [turn("a")], head: 0, onSend: vi.fn(), onStop: vi.fn(), ...over };
    act(() => { render(h(Thread, props), root); });
    return props;
  };
  const IDEAS: Idea[] = [
    { id: "fits", key: "board:orders", ask: "Show orders on a board", why: "An order moves from “New” to “Sent”." },
    { id: "planned", key: "said:let me add a note", ask: "Let me add a note", why: "" },
    { id: "dark", key: "dark", ask: "Add a dark mode", why: "It has one look." },
  ];
  const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-turn-next button")];
  const rows = () => [...root.querySelectorAll<HTMLElement>(".bd-next-row")];
  const press = async (name: string) => {
    const b = [...root.querySelectorAll<HTMLButtonElement>(".bd-next button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name);
    expect(b, name).toBeDefined();
    await act(async () => { b?.click(); });
  };
  const box = () => root.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement;
  const why = () => root.querySelector(".bd-idea-why")?.textContent ?? null;

  it("shows each idea with why it fits, in place of the fixed ones", () => {
    show({ ideas: IDEAS });
    expect(root.querySelector(".bd-next")?.getAttribute("aria-label")).toBe("Ideas for this app");
    expect(rows().map((r) => r.querySelector(".bd-next-ask")?.textContent)).toEqual(IDEAS.map((i) => i.ask));
    expect(rows().map((r) => r.querySelector(".bd-next-why")?.textContent ?? "")).toEqual(IDEAS.map((i) => i.why));
    expect(chips()).toEqual([]);
  });

  it("makes one with one press, sent as if the person had typed it", async () => {
    const props = show({ ideas: IDEAS });
    await press("Make it: Show orders on a board");
    expect(props.onSend).toHaveBeenCalledExactlyOnceWith("Show orders on a board");
    expect(box().value).toBe("");
  });

  it("puts one in the box to change its words, with why above it until they change, and sends nothing", async () => {
    const props = show({ ideas: IDEAS });
    await press("Change the words first: Show orders on a board");
    expect(box().value).toBe("Show orders on a board");
    expect(why()).toMatch(/An order moves/);
    expect(props.onSend).not.toHaveBeenCalled();
    await act(async () => { box().value = "Show orders on a big board"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(why()).toBeNull();
    expect(rows()).toHaveLength(0);
  });

  it("makes what needs no model without asking for it, and offers no words of it to change", async () => {
    const gained: Idea = { id: "gained", key: "gained:requests.photos", ask: "Keep photos with each request", why: "The ready-made Request desk has this now." };
    const onMakeIdea = vi.fn((idea: Idea) => idea.id === "gained");
    const props = show({ ideas: [gained, ...IDEAS], onMakeIdea });
    expect(root.querySelectorAll('[aria-label^="Change the words first"]')).toHaveLength(IDEAS.length);
    await press("Make it: Keep photos with each request");
    expect(onMakeIdea).toHaveBeenCalledExactlyOnceWith(gained);
    expect(props.onSend).not.toHaveBeenCalled();
    await press("Make it: Show orders on a board");
    expect(props.onSend).toHaveBeenCalledExactlyOnceWith("Show orders on a board");
  });

  it("turns one down for this app, and takes that back, with the keyboard kept in place", async () => {
    const onPass = vi.fn((key: string, down: boolean) => show({ ideas: down ? IDEAS.filter((i) => i.key !== key) : IDEAS, onPass }));
    show({ ideas: IDEAS, onPass });
    await press("Not for this app: Let me add a note");
    expect(onPass).toHaveBeenLastCalledWith("said:let me add a note", true);
    expect(rows()).toHaveLength(2);
    expect(root.querySelector(".bd-next-down")?.textContent).toContain("won't suggest that for this app again");
    expect(document.activeElement?.textContent).toBe("Undo");
    await press("Undo");
    expect(onPass).toHaveBeenLastCalledWith("said:let me add a note", false);
    expect(root.querySelector(".bd-next-down")).toBeNull();
    expect(rows()[1]?.contains(document.activeElement)).toBe(true);
  });

  it("still lets the last one be taken back", async () => {
    const onPass = vi.fn((_key: string, down: boolean) => show({ ideas: down ? [] : IDEAS.slice(0, 1), onPass }));
    show({ ideas: IDEAS.slice(0, 1), onPass });
    await press("Not for this app: Show orders on a board");
    expect(rows()).toHaveLength(0);
    await press("Undo");
    expect(rows()).toHaveLength(1);
  });

  it("shows one under the app until the rest are asked for", async () => {
    show({ ideas: IDEAS, docked: true });
    expect(rows()).toHaveLength(1);
    await press("2 more ideas");
    expect(rows()).toHaveLength(3);
  });

  it("offers nothing when nothing fits, and nothing while a change runs or an older version is on show", () => {
    show({ ideas: [] });
    expect(root.querySelector(".bd-next")).toBeNull();
    expect(chips()).toEqual([]);
    show({ ideas: IDEAS, running: { ask: "More" } });
    expect(root.querySelector(".bd-next")).toBeNull();
    show({ ideas: IDEAS, turns: [turn("a"), turn("b")], head: 0 });
    expect(root.querySelector(".bd-next")).toBeNull();
    // What does not work yet comes before anything new.
    show({ ideas: IDEAS, turns: [{ ...turn("a"), left: [{ code: "everyday.keep", message: "What a person adds is lost." }] }] });
    expect(root.querySelector(".bd-next")).toBeNull();
  });

  it("keeps the fixed follow-ups when the lab is off", () => {
    show();
    expect(root.querySelector(".bd-turn-next")?.getAttribute("aria-label")).toBe("Ideas for a next change");
    expect(chips().map((c) => c.textContent?.trim())).toEqual([...FOLLOW_UPS]);
  });
});
