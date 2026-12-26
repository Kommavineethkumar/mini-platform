// @vitest-environment happy-dom
// Edit text in place (Labs `labsWords`, docs/design/builder-words.md): where typed-over words land in the page, when the model
// is asked instead, the editor inside the preview, and the stage's Edit text button.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { splitPointed, withPointed } from "../src/core/point";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { bootWords, MAX_WORDS, readRetext, retext, retextAsk, retextPointed, wordsOn } from "../src/core/words";
import { AppStage } from "../src/ui/PreviewPane";

const PAGE = `<!doctype html>
<html><head><title>Habits</title><style>h1::after { content: "Habits"; }</style></head>
<body>
  <h1 class="big">
    Habits
  </h1>
  <p>Track one thing &amp; keep going.</p>
  <button id="add">Add habit</button>
  <!-- Add habit -->
  <script>const label = "Add habit";</script>
</body></html>`;

describe("where the new words land", () => {
  it("is off unless the Builder setting says so", () => {
    expect(wordsOn(undefined)).toBe(false);
    expect(wordsOn({ labsWords: true })).toBe(true);
    expect(wordsOn({ labsWords: "yes" })).toBe(false);
  });

  it("changes the one place the words stand, keeping the spacing around them", () => {
    const got = retext(PAGE, "Habits", "My habits");
    expect("html" in got && got.html).toContain("<h1 class=\"big\">\n    My habits\n  </h1>");
    // The title and the style hold the same word, but they are not text on the page.
    expect("html" in got && got.html).toContain("<title>Habits</title>");
    expect("html" in got && got.html).toContain('content: "Habits"');
  });

  it("reads entities in the page and escapes the new words", () => {
    const got = retext(PAGE, "Track one thing & keep going.", "Track <one> thing & go");
    expect("html" in got && got.html).toContain("<p>Track &lt;one&gt; thing &amp; go</p>");
  });

  it("leaves scripts and comments alone, so a label also in the script still changes in the page only", () => {
    const got = retext(PAGE, "Add habit", "New habit");
    expect("html" in got && got.html).toContain('<button id="add">New habit</button>');
    expect("html" in got && got.html).toContain('const label = "Add habit"');
    expect("html" in got && got.html).toContain("<!-- Add habit -->");
  });

  it("says why when it cannot change the words in place", () => {
    expect(retext(PAGE, "Not here", "x")).toEqual({ miss: "none" });
    expect(retext("<ul><li>Done</li><li>Done</li></ul>", "Done", "Finished")).toEqual({ miss: "many" });
  });

  it("leaves words to the model that the script puts back as it draws", () => {
    const page = (script: string) => `<h1>Tasks</h1><button class="b" id="add" type="button">New task</button><script type="application/json">{"x":"New task"}</script><script>${script}</script>`;
    const changed = (script: string) => "html" in retext(page(script), "New task", "Add a task");
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the words of an app's own script
    expect(changed('$("add").textContent = `New ${one}`;')).toBe(false);
    expect(changed('document.getElementById("add").innerText = busy ? "Adding" : label;')).toBe(false);
    expect(changed('document.querySelector("#add").innerHTML = label;')).toBe(false);
    expect(changed("btn.textContent = open ? 'Close' : 'New task';")).toBe(false);
    expect(changed('$("add").addEventListener("click", add); $("other").textContent = "None"; if ($("add").textContent === "x") y();')).toBe(true);
    expect("html" in retext(page('$("add").textContent = one;'), "Tasks", "Jobs")).toBe(true);
  });

  it("reads only real changes from the frame", () => {
    expect(readRetext({ before: " Add  habit ", after: "New habit", path: "#add", kind: "button" }))
      .toEqual({ before: "Add habit", after: "New habit", path: "#add", kind: "button" });
    expect(readRetext({ before: "Same", after: " Same ", path: "#a" })).toBeNull();
    expect(readRetext({ before: "Old", after: "   ", path: "#a" })).toBeNull();
    expect(readRetext({ before: "Old", after: "x".repeat(MAX_WORDS + 1), path: "#a" })).toBeNull();
    expect(readRetext({ before: "Old", after: "New", path: "#a", kind: 3 })?.kind).toBe("text");
  });

  it("asks the model with the place that was clicked when it has to", () => {
    const r = { before: "Add habit", after: "New habit", path: "#add", kind: "button" };
    expect(retextAsk(r)).toBe("Change “Add habit” to “New habit”");
    const ask = withPointed(retextAsk(r), [retextPointed(r)]);
    expect(splitPointed(ask)).toEqual({ said: "Change “Add habit” to “New habit”", pointed: ["the button “Add habit”"] });
  });

  it("puts the editor in the preview only when asked, and never in the smoke run", () => {
    expect(buildAppDoc(PAGE, { theme: "light" }, "c1")).not.toContain("data-mini-words");
    expect(buildAppDoc(PAGE, { theme: "light", words: true }, "c1")).toContain("data-mini-words");
    expect(buildAppDoc(PAGE, { theme: "light", words: true, smoke: "function(){}" }, "c1")).not.toContain("data-mini-words");
  });
});

describe("the editor inside the preview", () => {
  // Each editor listens on the test window, so each is turned off again: one left on would swallow every later click.
  const offs: (() => void)[] = [];
  afterEach(() => { for (const off of offs.splice(0)) off(); });
  function boot(getComputedStyle = window.getComputedStyle.bind(window)) {
    document.body.innerHTML = '<h1>Habits</h1><button id="go"><span>Go</span> now</button><p id="p">Keep going</p>';
    const posted: Record<string, unknown>[] = [];
    const parent = { postMessage: (m: { payload: string }) => posted.push(JSON.parse(m.payload)) };
    const win = {
      document, parent, getComputedStyle, addEventListener: window.addEventListener.bind(window),
    } as unknown as Window;
    bootWords(win, { channel: "c1", max: MAX_WORDS });
    const cmd = (type: string, body: object) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type, ...body }, source: parent as unknown as Window }));
    offs.push(() => cmd("words", { on: false }));
    return { posted, cmd };
  }
  const box = () => document.querySelector<HTMLInputElement>('[aria-label="New words"]');

  it("does nothing until Edit text is on, then opens a box over the words instead of pressing", () => {
    const { posted, cmd } = boot();
    const h1 = document.querySelector("h1") as HTMLElement;
    h1.click();
    expect(box()).toBeNull();
    cmd("words", { on: true });
    h1.click();
    expect(box()?.value).toBe("Habits");
    expect(h1.style.visibility).toBe("hidden");
    expect(posted).toEqual([]);
  });

  it("keeps a heading's size and weight while its words are typed over, also where the browser has no short form of its font", () => {
    // WebKit answers "" for the shorthand when a part of it has no short form.
    const { cmd } = boot((el) => new Proxy(window.getComputedStyle(el), { get: (cs, k) => (k === "font" ? "" : Reflect.get(cs, k)) }));
    const h1 = document.querySelector("h1") as HTMLElement;
    h1.style.cssText = "font-size:28px;font-weight:700;font-variant-numeric:tabular-nums";
    cmd("words", { on: true });
    h1.click();
    expect(box()?.style.fontSize).toBe("28px");
    expect(box()?.style.fontWeight).toBe("700");
  });

  it("keeps the new words on Enter and reports them", () => {
    const { posted, cmd } = boot();
    cmd("words", { on: true });
    (document.getElementById("p") as HTMLElement).click();
    const b = box() as HTMLInputElement;
    b.value = "Keep  going, always";
    b.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(box()).toBeNull();
    expect(document.getElementById("p")?.textContent).toBe("Keep going, always");
    expect(posted).toEqual([{ type: "retext", before: "Keep going", after: "Keep going, always", path: "#p", kind: "text" }]);
  });

  it("puts the words back on Esc, and Esc with no box open stops editing", () => {
    const { posted, cmd } = boot();
    cmd("words", { on: true });
    (document.querySelector("h1") as HTMLElement).click();
    const b = box() as HTMLInputElement;
    b.value = "Nope";
    b.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector("h1")?.textContent).toBe("Habits");
    expect(posted).toEqual([]);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(posted).toEqual([{ type: "words-off" }]);
  });

  it("with the keyboard: words are a Tab stop while Edit text is on, Enter opens them and gives the keyboard back to them", () => {
    const { posted, cmd } = boot();
    const p = document.getElementById("p") as HTMLElement;
    const key = (el: HTMLElement, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    expect(p.tabIndex).toBe(-1);
    cmd("words", { on: true });
    expect(p.tabIndex).toBe(0);
    p.focus();
    expect(document.activeElement).toBe(p);
    key(p, "Enter");
    expect(box()?.value).toBe("Keep going");
    expect(document.activeElement).toBe(box());
    // Enter and spaces in the box are the box's own.
    const b = box() as HTMLInputElement;
    b.value = "Keep at it";
    key(b, " ");
    expect(box()).toBe(b);
    key(b, "Enter");
    expect(posted).toMatchObject([{ type: "retext", before: "Keep going", after: "Keep at it", path: "#p" }]);
    expect(document.activeElement).toBe(p);
    key(p, "Enter");
    key(box() as HTMLElement, "Escape");
    expect(document.activeElement).toBe(p);
    expect(posted).toHaveLength(1);
    cmd("words", { on: false });
    expect(document.querySelector("[tabindex]")).toBeNull();
  });

  it("waits while a change runs: nothing opens and the app is still not pressed", () => {
    const { posted, cmd } = boot();
    cmd("words", { on: true });
    (document.querySelector("h1") as HTMLElement).click();
    cmd("words", { on: true, wait: true });
    expect(box()).toBeNull();
    let pressed = 0;
    document.getElementById("p")?.addEventListener("click", () => pressed++);
    (document.getElementById("p") as HTMLElement).click();
    expect(box()).toBeNull();
    expect(pressed).toBe(0);
    expect(posted).toEqual([]);
    cmd("words", { on: true, wait: false });
    (document.getElementById("p") as HTMLElement).click();
    expect(box()?.value).toBe("Keep going");
  });

  it("only opens on words that stand alone, not on a part that holds other parts", () => {
    const { cmd } = boot();
    cmd("words", { on: true });
    let pressed = 0;
    const go = document.getElementById("go") as HTMLButtonElement;
    go.addEventListener("click", () => pressed++);
    go.click();
    expect(box()).toBeNull();
    expect(pressed).toBe(0);
    (go.querySelector("span") as HTMLElement).click();
    expect(box()?.value).toBe("Go");
  });
});

describe("the stage's Edit text", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { render(null, root); root.remove(); });

  const app: AppDraft = {
    html: PAGE, header: { name: "Habits" } as AppDraft["header"], turns: [{ id: "a", at: 1, ask: "habits", sha: "s1", status: "done", fixes: 0, added: [] }],
    head: 0, snapshots: { s1: PAGE },
  };
  const draft: Draft = { ...draftOf("focus"), app };
  const button = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
  function stage(words?: { on: boolean; onToggle: (on: boolean) => void; busy?: boolean }, point?: { on: boolean; onToggle: (on: boolean) => void }) {
    act(() => {
      render(h(AppStage, {
        draft, theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(),
        ...(words ? { words: { ...words, onRetext: vi.fn() } } : {}),
        ...(point ? { point: { ...point, pins: [], onPointed: vi.fn() } } : {}),
      }), root);
    });
  }

  it("shows no Edit text while the lab is off, and puts no editor in the app", () => {
    stage();
    expect(button("Edit text")).toBeUndefined();
    expect(root.querySelector("iframe")?.getAttribute("srcdoc")).not.toContain("data-mini-words");
  });

  it("turns editing on, and the frame carries the editor", async () => {
    const onToggle = vi.fn();
    stage({ on: false, onToggle });
    expect(root.querySelector("iframe")?.getAttribute("srcdoc")).toContain("data-mini-words");
    await act(async () => { button("Edit text")?.click(); });
    expect(onToggle).toHaveBeenCalledWith(true);
  });

  it("waits while a change runs", () => {
    stage({ on: false, onToggle: vi.fn(), busy: true });
    expect(button("Edit text")?.disabled).toBe(true);
    expect(button("Edit text")?.title).toContain("Wait");
  });

  it("turns pointing off when editing text starts (both sit in Edit)", async () => {
    const words = vi.fn();
    const point = vi.fn();
    stage({ on: false, onToggle: words }, { on: true, onToggle: point });
    await act(async () => { button("Edit text")?.click(); });
    expect(point).toHaveBeenCalledWith(false);
    expect(words).toHaveBeenCalledWith(true);
  });
});
