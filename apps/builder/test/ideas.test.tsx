// @vitest-environment happy-dom
// Ideas from your app (Labs): the asks under a finished turn, read from the app itself.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLLOW_UPS } from "../src/core/examples";
import { ideasFor, ideasOn, MAX_IDEAS } from "../src/core/ideas";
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

  it("puts what makes the app harder to use first, each with a reason about this app", () => {
    const ideas = ideasFor(ROUGH);
    expect(ideas).toHaveLength(MAX_IDEAS);
    expect(ideas.map((i) => i.id)).toEqual(["icon-names", "field-labels", "empty-state"]);
    expect(ideas[0]?.why).toBe("1 button shows only an icon, so a screen reader can only say “button”.");
    expect(ideas[1]?.why).toMatch(/^1 field has only a hint/);
    for (const i of ideas) expect(i.ask).not.toMatch(/[<>{}]/);
  });

  it("offers more when asked for more, in order of how much they help", () => {
    expect(ideasFor(ROUGH, [], 20).filter((i) => i.id !== "follow-up").map((i) => i.id)).toEqual(["icon-names", "field-labels", "empty-state", "remember", "search", "count", "undo-delete", "sort", "dark", "focus"]);
  });

  it("does not offer what the app already does, and fills up with the plain follow-ups", () => {
    const ideas = ideasFor(TIDY);
    expect(ideas.every((i) => i.id === "follow-up")).toBe(true);
    // It can already search, so the plain "Add a search box" is not offered either.
    expect(ideas.map((i) => i.ask)).toEqual(FOLLOW_UPS.filter((a) => !/search/i.test(a)).slice(0, MAX_IDEAS));
    expect(ideas.every((i) => i.why === "")).toBe(true);
  });

  it("leaves out a plain follow-up for what the app already does", () => {
    const does = (body: string, script: string) => ideasFor(`<input type="search" aria-label="Find">${body}<script>${script}</script>`, [], 20).filter((i) => i.id === "follow-up").map((i) => i.ask);
    expect(does("<p>Hi</p>", "go();")).toEqual(FOLLOW_UPS.filter((a) => !/search/i.test(a)));
    expect(does("<button>Edit all</button>", "go();")).not.toContain("Let me edit something after I add it");
    expect(does("<p>Hi</p>", 'b.textContent = "Edit"; b.onclick = () => { d.showModal(); };')).not.toContain("Let me edit something after I add it");
    expect(does("<p>Hi</p>", 'a.download = "list.csv"; a.click();')).not.toContain("Let me save the list as a file");
    expect(does('<button role="tab">Overview</button>', "go();")).not.toContain("Add a short summary at the top");
  });

  it("leaves out an idea the person already asked for, by its words", () => {
    const ideas = ideasFor(ROUGH, ["give every icon button a name a screen-reader can say!"]);
    expect(ideas.map((i) => i.id)).toEqual(["field-labels", "empty-state", "remember"]);
  });

  it("never offers the plain search follow-up beside the search idea", () => {
    const listOnly = `<style>button:focus-visible{} @media (prefers-color-scheme: dark){}</style><label>Item <input></label>
<ul id="list"></ul><p>Nothing here yet</p><script>localStorage; const li = document.createElement("li");</script>`;
    const asks = ideasFor(listOnly, [], 6).map((i) => i.ask);
    expect(asks).toContain("Add a search box above the list");
    expect(asks).not.toContain("Add a search box");
  });

  it("leaves the look to Mini in an app Mini dresses, and offers what Mini can do with it", () => {
    const kept = `<style data-mini-style="focus blue regular sans">body{--accent:#0b63ce}</style><style>.row{display:flex}</style><h1>Follow-ups</h1><p>Nothing here yet</p>
<input type="search" aria-label="Search"><label>Due <input type="date"></label><ul id="list"></ul><script>var rows = JSON.parse(localStorage.getItem("app:rows") || "[]"); rows.sort(); /* newest */ var undo; function total() { el.textContent = rows.length; }</script>`;
    const ids = ideasFor(kept, [], 20).map((i) => i.id);
    expect(ids).not.toContain("dark");
    expect(ids).not.toContain("focus");
    expect(ids).toEqual(expect.arrayContaining(["records", "widget", "reminders"]));
  });

  it("has only the plain follow-ups with no app yet", () => {
    expect(ideasFor(undefined).map((i) => i.ask)).toEqual(FOLLOW_UPS.slice(0, MAX_IDEAS));
    expect(ideasFor("   ").map((i) => i.id)).toEqual(["follow-up", "follow-up", "follow-up"]);
  });

  it("reads comments as nothing", () => {
    const ideas = ideasFor(`<!-- <button>${ICON}</button> --><p>Hello</p>`);
    expect(ideas.map((i) => i.id)).not.toContain("icon-names");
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
  const chips = () => [...root.querySelectorAll<HTMLButtonElement>(".bd-turn-next button")];
  const box = () => root.querySelector<HTMLTextAreaElement>("textarea") as HTMLTextAreaElement;
  const why = () => root.querySelector(".bd-idea-why")?.textContent ?? null;

  it("shows the app's ideas with their reasons, under a name that says where they came from", () => {
    show({ ideas: ideasFor(ROUGH) });
    expect(root.querySelector(".bd-turn-next")?.getAttribute("aria-label")).toBe("Ideas from your app");
    expect(chips().map((c) => c.textContent?.trim())).toEqual(ideasFor(ROUGH).map((i) => i.ask));
    expect(chips()[0]?.getAttribute("title")).toMatch(/only an icon/);
  });

  it("fills the box with the idea, says why above it, and sends nothing", async () => {
    const props = show({ ideas: ideasFor(ROUGH) });
    expect(why()).toBeNull();
    await act(async () => { chips()[0]?.click(); });
    expect(box().value).toBe("Give every icon button a name a screen reader can say");
    expect(why()).toMatch(/1 button shows only an icon/);
    expect(props.onSend).not.toHaveBeenCalled();
  });

  it("lets go of the reason once the words in the box are changed", async () => {
    show({ ideas: ideasFor(ROUGH) });
    await act(async () => { chips()[1]?.click(); });
    expect(why()).not.toBeNull();
    await act(async () => { box().value = "Give the fields labels in bold"; box().dispatchEvent(new Event("input", { bubbles: true })); });
    expect(why()).toBeNull();
  });

  it("shows a plain follow-up with no reason line", async () => {
    show({ ideas: ideasFor(TIDY) });
    expect(chips()[0]?.hasAttribute("title")).toBe(false);
    await act(async () => { chips()[0]?.click(); });
    expect(why()).toBeNull();
  });

  it("keeps the fixed follow-ups when the lab is off", () => {
    show();
    expect(root.querySelector(".bd-turn-next")?.getAttribute("aria-label")).toBe("Ideas for a next change");
    expect(chips().map((c) => c.textContent?.trim())).toEqual([...FOLLOW_UPS]);
  });
});
