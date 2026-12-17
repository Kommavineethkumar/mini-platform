// @vitest-environment happy-dom
// Watch it work (Labs `labsWatchWork`, docs/design/builder-watch-work.md): reading where each edit lands while the reply
// streams, Leave it dropping an edit before the change is put together, and the overlay inside the preview frame.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { runTurn, type TurnRequest } from "../src/core/app/engine";
import { draftOf } from "../src/core/blueprints";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import {
  blocksSoFar, bootWatch, claimsAfter, forFrame, hintsOf, leftSearches, MAX_CLAIMS, readLeave, toggleLeft, type Tracked, watchOn,
} from "../src/core/watchWork";

const SOURCE = `<!doctype html>
<html lang="en">
<head>
<style>
:root { --gap: 8px; }
body { margin: 0; font-family: system-ui; }
.card { padding: 12px; }
.card:hover h2::after { content: "!"; }
</style>
</head>
<body>
<main>
<h1 id="title">Habits</h1>
<section class="card"><h2>Today</h2><p>Drink water</p></section>
<button id="add">Add habit</button>
</main>
<script>
const list = [];
document.getElementById("add").addEventListener("click", () => list.push(1));
function tidy() { return list.length; }
</script>
</body>
</html>`;

const edit = (search: string, replace: string) => `<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;

describe("Watch it work", () => {
  it("is off unless the Builder setting says so", () => {
    expect(watchOn(undefined)).toBe(false);
    expect(watchOn({})).toBe(false);
    expect(watchOn({ labsWatchWork: "yes" })).toBe(false);
    expect(watchOn({ labsWatchWork: true })).toBe(true);
  });

  it("knows an edit once its SEARCH half is closed, and that it is written once its REPLACE half ends", () => {
    expect(blocksSoFar("Here we go\n<<<<<<< SEARCH\n<h1 id=\"title\">Hab").blocks).toEqual([]);
    const half = blocksSoFar("<<<<<<< SEARCH\n<h1 id=\"title\">Habits</h1>\n=======\n<h1 id=\"title\">My ha");
    expect(half.blocks).toEqual([{ search: '<h1 id="title">Habits</h1>', state: "writing" }]);
    const whole = blocksSoFar(`${edit("a", "b")}\n${edit("c", "d")}\r\n`);
    expect(whole.blocks.map((b) => [b.search, b.state])).toEqual([["a", "written"], ["c", "written"]]);
    expect(whole.whole).toBe(false);
    expect(blocksSoFar('@@APP\n{"name":"x"}\n@@END\n<!doctype html>').whole).toBe(true);
  });

  it("reads a SEARCH line inside a REPLACE half as text, as the parser does", () => {
    const got = blocksSoFar("<<<<<<< SEARCH\nx\n=======\n<<<<<<< SEARCH\ny");
    expect(got.blocks).toEqual([{ search: "x", state: "writing" }]);
  });

  it("finds markup by id, class and the words it shows", () => {
    expect(hintsOf('<h1 id="title">Habits</h1>', SOURCE)).toEqual({ scope: "part", ids: ["title"], selectors: [], texts: ["Habits"] });
    const card = hintsOf('<section class="card"><h2>Today</h2><p>Drink water</p></section>', SOURCE);
    expect(card.selectors).toEqual([".card"]);
    expect(card.texts).toEqual(["Today", "Drink water"]);
    expect(hintsOf("<main>\n<h1", SOURCE).scope).toBe("how");
  });

  it("reads a style edit as its rule's selectors, and :root, html, body or * alone as the look of the whole app", () => {
    expect(hintsOf(".card { padding: 12px; }", SOURCE)).toMatchObject({ scope: "part", selectors: [".card"] });
    expect(hintsOf("  padding: 12px;", SOURCE)).toMatchObject({ scope: "part", selectors: [".card"] });
    expect(hintsOf('.card:hover h2::after { content: "!"; }', SOURCE).selectors).toEqual([".card h2"]);
    expect(hintsOf("body { margin: 0; font-family: system-ui; }", SOURCE).scope).toBe("look");
    expect(hintsOf(":root { --gap: 8px; }", SOURCE).scope).toBe("look");
  });

  it("reads a script edit as what it looks up, or as how the app works when it looks nothing up", () => {
    expect(hintsOf('document.getElementById("add").addEventListener("click", () => list.push(1));', SOURCE)).toMatchObject({ scope: "part", ids: ["add"] });
    expect(hintsOf("function tidy() { return list.length; }", SOURCE).scope).toBe("how");
  });

  it("keeps what the person said about a place while the reply grows, and leaves earlier rounds alone", () => {
    const first = `${edit('<h1 id="title">Habits</h1>', '<h1 id="title">My habits</h1>')}\n<<<<<<< SEARCH\n.card { padding: 12px; }\n=======\n`;
    let claims = claimsAfter([], 1, first, SOURCE);
    expect(claims.map((c) => [c.id, c.state, c.hints.scope])).toEqual([["1.0", "written", "part"], ["1.1", "writing", "part"]]);
    claims = toggleLeft(claims, "1.1");
    claims = claimsAfter(claims, 1, `${first}.card { padding: 20px; }\n>>>>>>> REPLACE`, SOURCE);
    expect(claims[1]).toMatchObject({ id: "1.1", left: true, state: "written" });
    expect([...leftSearches(claims)]).toEqual([".card { padding: 12px; }"]);
    claims = claimsAfter(claims, 2, edit("function tidy() { return list.length; }", "x"), SOURCE);
    expect(claims.map((c) => c.id)).toEqual(["1.0", "1.1", "2.0"]);
    expect(forFrame(claims).every((c) => !("search" in c))).toBe(true);
    expect(toggleLeft(claims, "1.1")[1].left).toBe(false);
  });

  it("shows a full rewrite as one place that cannot be left, and keeps only the latest places", () => {
    const all = claimsAfter([], 1, '@@APP\n{"name":"x"}\n@@END\n<!doctype', SOURCE);
    expect(all).toHaveLength(1);
    expect(all[0].hints.scope).toBe("all");
    expect(toggleLeft(all, all[0].id)[0].left).toBe(false);
    const many = Array.from({ length: 12 }, (_, i) => edit(`<p>row ${i} here</p>`, "x")).join("\n");
    expect(claimsAfter([], 1, many, SOURCE)).toHaveLength(MAX_CLAIMS);
  });

  it("takes a Leave it from the frame only for a place it knows", () => {
    const known: Tracked[] = [{ id: "1.0", search: "a", hints: { scope: "how", ids: [], selectors: [], texts: [] }, state: "writing", left: false }];
    expect(readLeave({ id: "1.0" }, known)).toBe("1.0");
    expect(readLeave({ id: "9.9" }, known)).toBeNull();
    expect(readLeave({ id: 3 }, known)).toBeNull();
  });
});

describe("the engine with Watch it work", () => {
  const app = (label: string) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Tally</title>
<style>
body { margin: 0; font-family: system-ui; }
</style>
</head>
<body>
<main>
<h1>Tally</h1>
<button id="add">${label}</button>
<p id="count">0</p>
</main>
<script>
const out = document.getElementById("count");
document.getElementById("add").addEventListener("click", () => { out.textContent = String(Number(out.textContent) + 1); });
</script>
</body>
</html>`;
  const header = '@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END';

  function scripted(replies: string[], size = 40) {
    let n = 0;
    return async function* (): AsyncIterable<ModelChunk> {
      const reply = replies[n++] ?? "";
      for (let i = 0; i < reply.length; i += size) yield { type: "text", text: reply.slice(i, i + size) };
      yield { type: "done" };
    };
  }
  const request = (draft: Draft, ask: string, model: TurnRequest["model"], extra: Partial<TurnRequest> = {}): TurnRequest =>
    ({ draft, ask, model, signal: new AbortController().signal, emit: () => {}, ...extra });

  async function made(): Promise<Draft> {
    const result = await runTurn(request(draftOf("focus"), "A tally", scripted([`@@SAY Made it.\n${header}\n${app("Add")}`])));
    expect(result.committed).toBe(true);
    return result.draft;
  }

  it("hands each reply to the stage as it arrives, round by round", async () => {
    const draft = await made();
    const seen: [number, number][] = [];
    const reply = edit('<button id="add">Add</button>', '<button id="add">Count one</button>');
    const result = await runTurn(request(draft, "rename the button", scripted([reply]), { onReply: (text, round) => seen.push([text.length, round]) }));
    expect(result.committed).toBe(true);
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.at(-1)).toEqual([reply.length, 1]);
    expect(seen.every(([, r]) => r === 1)).toBe(true);
  });

  it("drops an edit the person left out, applies the rest, and says which was left", async () => {
    const draft = await made();
    const keep = edit("<h1>Tally</h1>", "<h1>My tally</h1>");
    const drop = edit('<button id="add">Add</button>', '<button id="add">Plus</button>');
    const result = await runTurn(request(draft, "two things", scripted([`${keep}\n${drop}`]), { leave: () => new Set(['<button id="add">Add</button>']) }));
    expect(result.committed).toBe(true);
    const html = result.draft.app?.html ?? "";
    expect(html).toContain("<h1>My tally</h1>");
    expect(html).toContain('<button id="add">Add</button>');
    expect(result.leftOut).toEqual(['<button id="add">Add</button>']);
  });

  it("changes nothing and hands the ask back when every edit was left out", async () => {
    const draft = await made();
    const only = edit("<h1>Tally</h1>", "<h1>My tally</h1>");
    const result = await runTurn(request(draft, "rename", scripted([only]), { leave: () => new Set(["<h1>Tally</h1>"]) }));
    expect(result.committed).toBe(false);
    expect(result.status).toBe("stopped");
    expect(result.ask).toBe("rename");
  });

  it("applies every edit when nothing is left out", async () => {
    const draft = await made();
    const result = await runTurn(request(draft, "rename", scripted([edit("<h1>Tally</h1>", "<h1>Count</h1>")])));
    expect(result.committed).toBe(true);
    expect(result.leftOut).toBeUndefined();
  });
});

describe("the overlay inside the preview", () => {
  function boot(html = '<main><h1 id="title">Habits</h1><section class="card"><h2>Today</h2></section></main>') {
    document.head.innerHTML = "";
    document.body.innerHTML = html;
    // happy-dom lays nothing out; give every element a box so the overlay treats it as shown.
    Element.prototype.getBoundingClientRect = () => ({ left: 10, top: 10, right: 110, bottom: 40, width: 100, height: 30, x: 10, y: 10, toJSON() {} }) as DOMRect;
    const posted: Record<string, unknown>[] = [];
    const parent = { postMessage: (m: { payload: string }) => posted.push(JSON.parse(m.payload)) };
    const win = {
      document, parent, innerWidth: 800, innerHeight: 600, matchMedia: window.matchMedia.bind(window),
      getComputedStyle: window.getComputedStyle.bind(window), requestAnimationFrame: () => 0,
      addEventListener: window.addEventListener.bind(window),
    } as unknown as Window;
    bootWatch(win, { channel: "c1" });
    const cmd = (body: object) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type: "watch", ...body }, source: parent as unknown as Window }));
    return { posted, cmd };
  }
  const part = (id: string, hints: Partial<Tracked["hints"]>, state = "writing", left = false) =>
    ({ id, hints: { scope: "part", ids: [], selectors: [], texts: [], ...hints }, state, left });

  it("draws the place being changed with Builder's tag and a plain line, and Leave it asks the parent", () => {
    const { posted, cmd } = boot();
    cmd({ phase: "running", claims: [part("1.0", { ids: ["title"] })] });
    const layer = document.querySelector("[data-mini-watch].mw-layer");
    expect(layer?.querySelectorAll(".mw-field")).toHaveLength(1);
    expect(layer?.textContent).toContain("Builder");
    expect(layer?.textContent).toContain("Changing the heading “Habits”");
    const leave = layer?.querySelector<HTMLButtonElement>(".mw-leave");
    expect(leave?.textContent).toBe("Leave it");
    leave?.click();
    expect(posted).toEqual([{ type: "watch-leave", id: "1.0" }]);
  });

  it("says what really happened once the change is kept, with no Leave it", () => {
    const { cmd } = boot();
    cmd({ phase: "done", claims: [part("1.0", { ids: ["title"] }, "written"), part("1.1", { selectors: [".card"] }, "written", true)] });
    const text = document.querySelector(".mw-layer")?.textContent ?? "";
    expect(text).toContain("Changed the heading “Habits”");
    expect(text).toContain("Kept the section “Today” as it was");
    expect(document.querySelector(".mw-leave")).toBeNull();
    expect(document.querySelector(".mw-who")).toBeNull();
  });

  it("names the look of the whole app and how it works without a place, and skips places it cannot find", () => {
    const { cmd } = boot();
    cmd({ phase: "running", claims: [part("1.0", { ids: ["nowhere"] }), { id: "1.1", hints: { scope: "look", ids: [], selectors: [], texts: [] }, state: "written", left: false }, { id: "1.2", hints: { scope: "how", ids: [], selectors: [], texts: [] }, state: "writing", left: false }]});
    const text = document.querySelector(".mw-layer")?.textContent ?? "";
    expect(text).toContain("The look of the whole app");
    expect(text).toContain("Changing how it works");
    expect(document.querySelectorAll(".mw-field")).toHaveLength(1);
  });

  it("clears on off, and ignores commands from anywhere but the parent on its own channel", () => {
    const { cmd } = boot();
    window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type: "watch", phase: "running", claims: [part("1.0", { ids: ["title"] })] } }));
    expect(document.querySelectorAll(".mw-field")).toHaveLength(0);
    cmd({ phase: "running", claims: [part("1.0", { ids: ["title"] })] });
    expect(document.querySelectorAll(".mw-field")).toHaveLength(1);
    cmd({ phase: "off", claims: [] });
    expect(document.querySelectorAll(".mw-field")).toHaveLength(0);
  });

  it("is in the preview only when asked for, and never in the smoke run", () => {
    const html = '<!doctype html><html><body><h1>Hi</h1></body></html>';
    expect(buildAppDoc(html, { theme: "light" }, "c1")).not.toContain("mw-layer");
    expect(buildAppDoc(html, { theme: "light", watch: true }, "c1")).toContain("mw-layer");
    expect(buildAppDoc(html, { theme: "light", watch: true, smoke: "function(){}" }, "c1")).not.toContain("mw-layer");
  });
});
