// How Builder designs an app (docs/design/builder-app-kit.md, "The soft look" and "The design review"): the look a plan picks is
// one people can read in light and dark, an app from before it stays as it was, and the review looks at what is really on the
// screen and never changes what the app does.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { lookText } from "../src/core/app/design";
import { designFindings, designMessages, outlineText, sameWork } from "../src/core/app/designReview";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import { TONE_LIGHTS, TONES } from "../src/core/app/kitLook";
import { ACCENTS, DISPLAYS, LAYOUTS, parseStyle, readStyle, softColours, type Style, styleCss, styleLine } from "../src/core/app/look";
import { lookOf, planForPeople } from "../src/core/app/planread";
import { readSeen, type Seen } from "../src/core/app/seen";
import type { PromptMessage } from "../src/core/app/prompt";
import { runSmoke, type SmokePass } from "../src/core/app/smoke";
import { draftOf } from "../src/core/blueprints";

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const lum = (hex: string) => {
  const [r, g, b] = channels(hex).map((v) => v / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const mix = (a: string, b: string, t: number) => `#${channels(a).map((v, i) => Math.round(v * t + channels(b)[i] * (1 - t)).toString(16).padStart(2, "0")).join("")}`;
/** Colours a plan could name: bright, dark, pale and grey ones. */
const HEXES = ["#c8442b", "#2f6b4f", "#7a3b69", "#1f6f78", "#a86a12", "#2b3a67", "#475569", "#ffd400", "#00e5ff", "#101010", "#f5f5f5"] as const;
const MINI = { light: ["#f8f8fa", "#ffffff"], dark: ["#0f0f12", "#17171c"] } as const;
/** Mini's own small text, light and dark (packages/kit/src/tokens.css), where a ground sets none. */
const MUTED = { light: "#545663", dark: "#b0b0bc" } as const;
const themes = ["light", "dark"] as const;
/** What `body` is given in one theme. */
const vars = (style: Style, theme: (typeof themes)[number]) => {
  const css = styleCss(style);
  const block = theme === "light" ? /^body\{([^}]*)\}/.exec(css)?.[1] : /:root\.dark body[^{]*\{([^}]*)\}/.exec(css)?.[1];
  return Object.fromEntries((block ?? "").split(";").map((d) => d.split(/:(.*)/s).slice(0, 2)));
};

describe("the soft look", () => {
  it("can be read in light and dark, whatever colour the plan picks", () => {
    for (const accent of [...ACCENTS, ...HEXES])
      for (const theme of themes) {
        const v = vars(parseStyle(`focus ${accent} regular sans soft`), theme), at = `${accent} in ${theme}`;
        for (const s of [v["--page"], v["--card"], v["--accent-soft"]]) {
          expect(contrast(v["--accent"], s), `${at} on ${s}`).toBeGreaterThanOrEqual(4.5);
          expect(contrast(MUTED[theme], s), `${at}, small text on ${s}`).toBeGreaterThanOrEqual(4.5);
        }
        expect(contrast(v["--on-accent"], v["--accent"]), at).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--on-accent"], v["--accent-lit"]), `${at}, the lit edge of the main button`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--accent-deep"], v["--accent-light"]), `${at}, deep on light`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(v["--accent-strong"], v["--card"]), `${at}, a bar on a card`).toBeGreaterThanOrEqual(3);
      }
  });

  it("goes from light to deep in the app's own hue, and stays grey for a grey", () => {
    for (const accent of ["#2b7be9", "#e2603f", "#2f9e58"] as const) {
      const day = softColours(accent, "light"), night = softColours(accent, "dark");
      const byDay = [day.page, day.light, day.mid, day.strong, day.deep].map(lum), atNight = [night.page, night.light, night.mid, night.strong, night.deep].map(lum);
      expect(byDay).toEqual([...byDay].sort((a, b) => b - a));
      expect(atNight).toEqual([...atNight].sort((a, b) => a - b));
      const top = (hex: string) => channels(hex).indexOf(Math.max(...channels(hex)));
      expect([day.light, day.mid, day.strong].map(top)).toEqual(Array(3).fill(top(accent)));
    }
    const [r, g, b] = channels(softColours("#808080", "light").strong);
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThan(3);
  });

  it("gives each tone enough contrast as text and on its fills", () => {
    for (const [tone, pair] of Object.entries(TONES))
      for (const accent of HEXES)
        for (const [at, theme] of themes.entries()) {
          const { page, card } = softColours(accent, theme), ink = pair[at], light = TONE_LIGHTS[tone as keyof typeof TONES][at];
          for (const s of [page, card, light, mix(light, card, 0.55), mix(ink, card, 0.12), ...MINI[theme]]) expect(contrast(ink, s), `${tone} on ${s}, ${accent} ${theme}`).toBeGreaterThanOrEqual(4.5);
        }
  });

  it("is kept in the app's marker, and an app from before it says and gets nothing new", () => {
    for (const layout of LAYOUTS) for (const display of DISPLAYS) {
      const style = parseStyle(`${layout} #1f6f78 compact ${display} soft @mini`);
      expect(parseStyle(styleLine(style))).toEqual(style);
      expect(style).toMatchObject({ layout, display, soft: true });
    }
    const old = parseStyle("board teal compact book");
    expect(old).not.toHaveProperty("soft");
    expect(styleLine(old)).toBe("board teal compact book");
    expect(styleCss(old)).not.toMatch(/--accent-light|--r-|--page:|\.stat-row/);
    expect(lookText(old)).toBe("");
  });

  it("is also what an app made with a band, paper or square corners gets now", () => {
    for (const was of ["focus #c8302b regular strong band round @mini", "list-detail #b4451f regular book paper soft", "dashboard #1f5c4a compact mono plain crisp"]) {
      expect(parseStyle(was)).toMatchObject({ soft: true });
      expect(styleCss(parseStyle(was))).toBe(styleCss(parseStyle(was.replace(/ (strong|mono) /, " sans ").replace(/(band round|paper soft|plain crisp)/, "soft"))));
    }
  });

  it("is told to the writer in words", () => {
    const text = lookText(parseStyle("focus #c8302b compact rounded soft"));
    for (const words of ["#c8302b", "soft look", "round headings", "tight spacing"]) expect(text).toContain(words);
  });

  it("is in the plan a person reads", () => {
    const plan = "APP: Tally - Count things.\nLOOK: The count is largest.\nIt turns green at the goal.\nFEATURES:\n1. Add one.";
    expect(lookOf(plan)).toContain("The count is largest.");
    expect(lookOf(plan)).toContain("green at the goal");
    expect(lookOf(plan)).not.toContain("Add one");
    expect(lookOf("APP: Tally")).toBe("");
    expect(JSON.stringify(planForPeople(plan))).toContain("How it looks");
  });
});

const text = (words: string, y: number, size = 14, weight = 400, x = 40) => ({ text: words, x, y, size, weight });
const seen = (over: Partial<Seen> = {}): Seen => ({
  width: 1280, height: 800, fields: 0, nested: 0, bottom: 760,
  texts: [text("Tally", 30, 30, 700), text("Visitors today", 90), text("128", 120, 72, 700), text("Best day was Tuesday", 220)],
  boxes: [{ name: "panel", x: 40, y: 80, w: 700, h: 300 }], ...over,
});

describe("what the review sees", () => {
  it("trims what the frame sent, since it comes from the app", () => {
    const read = readSeen({ width: 1280.4, height: 800, bottom: -5, fields: "4", nested: 2, texts: [{ text: `  a\n${"b".repeat(90)}`, x: 1.6, y: Number.NaN, size: 14, weight: 700 }, { text: "", size: 14 }, 7], boxes: [{ name: 5, w: 1e9 }, null] });
    expect(read).toMatchObject({ width: 1280, height: 800, bottom: 0, fields: 0, nested: 2, boxes: [{ name: "", w: 100_000 }] });
    expect(read?.texts).toHaveLength(1);
    expect(read?.texts[0]).toMatchObject({ x: 2, y: 0 });
    expect(read?.texts[0].text).toHaveLength(40);
    expect(readSeen({ texts: Array(500).fill(text("a", 1)), width: 10, height: 10 })?.texts).toHaveLength(60);
    for (const bad of [null, undefined, "x", [], {}, { width: 0, height: 0 }]) expect(readSeen(bad)).toBeUndefined();
  });

  it("finds nothing wrong with a screen that is right", () => {
    expect(designFindings({ wide: seen(), narrow: seen({ width: 390, boxes: [{ name: "panel", x: 16, y: 120, w: 358, h: 300 }] }) })).toEqual([]);
    expect(designFindings({})).toEqual([]);
  });

  it("names each fault the numbers show", () => {
    const one = (over: Partial<Seen>) => designFindings({ wide: seen(over) });
    expect(one({ fields: 6 })[0]).toContain("6 fields stand open");
    const flat = [text("Tally", 30, 18, 700), text("Everything is the same size here", 90)];
    expect(one({ texts: flat })[0]).toContain("Nothing stands out");
    expect(one({ texts: flat, boxes: [{ name: 'drawing "Dial"', x: 0, y: 0, w: 300, h: 300 }] })).toEqual([]); // a drawing leads instead
    expect(one({ texts: [...[40, 30, 24, 20, 17, 14, 13, 11].map((s, i) => text("words", i * 30, s)), text("most of the words are this size", 300, 13)] })[0]).toContain("8 text sizes");
    expect(one({ nested: 1 })[0]).toContain("1 panel sits inside");
    expect(one({ bottom: 300 })[0]).toContain("lower half is bare");
    expect(one({ texts: [...seen().texts, text("THIS WEEK", 300)] })[0]).toContain('"THIS WEEK"');
    expect(one({ texts: [...seen().texts, text("USD 40", 300), text("NASA", 320)] })).toEqual([]);
    const late = designFindings({ wide: seen(), narrow: seen({ width: 390, boxes: [{ name: "panel", x: 16, y: 500, w: 358, h: 200 }] }) });
    expect(late[0]).toContain("In a narrow window");
  });

  it("is given to the model in the order it is seen, with what the brief asked for", () => {
    const outline = outlineText({ wide: seen(), narrow: seen({ width: 390 }) });
    expect(outline.indexOf("Visitors today")).toBeLessThan(outline.indexOf('"128"'));
    expect(outline).toContain('120 40 72px bold "128"');
    expect(outline).toContain("80 40 700x300 panel");
    expect(outline).toContain("A narrow window, 390 by 800");
    const messages = designMessages("<p>app</p>", { wide: seen() }, ["One.", "Two.", "Three.", "Four.", "Five."], "The count is largest.");
    const user = messages?.[1].content ?? "";
    expect(user).toContain("LOOK (from the brief): The count is largest.");
    expect(user).toContain("- Four.");
    expect(user).not.toContain("- Five.");
    expect(designMessages("<p>app</p>", {}, [], "")).toBeNull();
    expect(designMessages("x".repeat(400_000), { wide: seen() }, [], "")).toBeNull(); // more than an edit may send
  });
});

describe("sameWork", () => {
  const was = '<button id="add">Add</button><button id="more">More</button><script>function draw() {} const n = load("app:n", 0); mini.notify("x"); addEventListener("click", draw);</script>';
  it("lets the look change", () => {
    expect(sameWork(was, was.replace("<button id=\"add\">", '<style>.a{color:red}</style><button class="button primary" id="add">'))).toBe(true);
  });
  it("refuses an edit that drops an id, a button, a function, a saved key, an event or a call", () => {
    for (const [from, to] of [['id="more"', ""], ['<button id="more">More</button>', '<i id="more">More</i>'], ["function draw()", "function paint()"], ['"app:n"', '"app:m"'], ["addEventListener", "on"], ["mini.notify(", "alert("]] as const)
      expect(sameWork(`${was}${" ".repeat(200)}`, `${was.replace(from, to)}${" ".repeat(200)}`), from).toBe(false);
    expect(sameWork(`${was}${"x".repeat(2000)}`, was)).toBe(false);
  });
});

describe("the look at a narrow window", () => {
  const pass = (over: Partial<SmokePass> = {}): SmokePass => ({ errors: [], warnings: [], pressed: [], skipped: [], filled: 0, saved: {}, ...over }) as SmokePass;
  const signal = () => new AbortController().signal;

  it("is one more frame that is only looked at, and tells what the narrow width alone breaks", async () => {
    const modes: unknown[] = [];
    const wide = { code: "layout.clipped", label: "Total" } as const;
    const result = await runSmoke(async (seed, _signal, mode) => {
      modes.push(mode);
      if (mode?.kind === "narrow") return pass({ seen: seen({ width: 390 }), warnings: [{ code: "layout.overflow", label: "page" }, wide, { code: "layout.contrast", label: "x" } as SmokePass["warnings"][number]] });
      return pass(Object.keys(seed).length === 0 ? { seen: seen(), warnings: [wide] } : {});
    }, { signal: signal(), narrow: true });
    expect(modes.filter(Boolean)).toEqual([{ kind: "narrow" }]);
    expect(result.seen?.wide?.width).toBe(1280);
    expect(result.seen?.narrow?.width).toBe(390);
    const narrow = result.problems.filter((p) => p.message.includes("narrow window"));
    expect(narrow.map((p) => [p.code, p.severity])).toEqual([["layout.overflow", "warn"]]);
    expect(result.run.passed).toBe(true);
    expect((await runSmoke(async () => pass(), { signal: signal() })).seen).toBeUndefined();
  });
});

const BRIEF = 'APP: Tally - Count things.\nLOOK: The count is by far the largest.\nDATA: count, saved under "app:count".\nFEATURES:\n1. Add one to the count.\nDONE WHEN:\n- Pressing Add raises the count by one.\nSTYLE: focus #2f6b4f regular strong tint round';
const APP = '@@SAY Made a tally.\n@@APP\n{"name":"Tally","description":"Count things.","icon":"check","permissions":[]}\n@@END\n<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Tally</title><style>#n{font-size:20px}</style></head>\n<body><button id="add">Add</button><p id="n">0</p>\n<script>\nconst n = document.getElementById("n");\ndocument.getElementById("add").addEventListener("click", () => { n.textContent = String(Number(n.textContent) + 1); });\n</script></body></html>';
const edit = (from: string, to: string) => `<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;
const BIGGER = edit("<style>#n{font-size:20px}</style>", "<style>#n{font-size:96px}</style>");

function turn(replies: readonly (string | Error)[], extra: Partial<TurnRequest> = {}) {
  const calls: PromptMessage[][] = [], lines: string[] = [];
  const model = async function* (messages: PromptMessage[], _options: ModelOptions): AsyncIterable<ModelChunk> {
    const reply = replies[calls.push(messages) - 1];
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    if (reply instanceof Error) throw reply;
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  const req: TurnRequest = { draft: draftOf("focus"), ask: "A tally counter", model, signal: new AbortController().signal, emit: (l) => lines.push(l), plan: true, review: true, smoke: async () => ({ problems: [], seen: { wide: seen() } }), ...extra };
  return { req, calls, lines };
}
const htmlOf = async (req: TurnRequest) => { const r = await runTurn(req); expect(r).toMatchObject({ status: "done", committed: true }); return r.draft.app?.html ?? ""; };

describe("the design review of a new app", () => {
  it("looks at the measured screen after the app works, and keeps what makes it better", async () => {
    const { req, calls, lines } = turn([BRIEF, APP, "@@OK", BIGGER]);
    const html = await htmlOf(req);
    expect(html).toContain("#n{font-size:96px}");
    expect(readStyle(html)).toEqual(parseStyle("focus #2f6b4f regular strong tint round @mini"));
    expect(calls).toHaveLength(4);
    expect(calls[3][1].content).toContain("The count is by far the largest.");
    expect(calls[3][1].content).toContain('"Visitors today"');
    expect(lines).toEqual(expect.arrayContaining([PROGRESS.designing, PROGRESS.designFix]));
  });

  it("leaves the app as it was when nothing needs doing, or the edit misses, drops something, breaks it or never comes", async () => {
    const replies = ["@@OK", "It looks good.", edit("<nope>", "<p>"), edit('<button id="add">Add</button>', '<b id="add">Add</b>'), APP, new Error("The model is busy.")];
    for (const reply of replies) expect(await htmlOf(turn([BRIEF, APP, "@@OK", reply]).req), String(reply)).toContain("#n{font-size:20px}");
    // An edit that makes the page scroll sideways, or stops the app, is not kept either.
    for (const problem of [{ code: "layout.overflow", message: "It scrolls sideways.", severity: "warn" as const }, { code: "js.error", message: "It broke." }]) {
      const smoke = async (html: string) => ({ problems: html.includes("96px") ? [problem] : [], seen: { wide: seen() } });
      expect(await htmlOf(turn([BRIEF, APP, "@@OK", BIGGER], { smoke }).req), problem.code).toContain("#n{font-size:20px}");
    }
  });

  it("is not asked for when the screen was not measured, on a small model, or for a change to an app", async () => {
    const unseen = turn([BRIEF, APP, "@@OK"], { smoke: async () => [] });
    await htmlOf(unseen.req);
    expect(unseen.calls).toHaveLength(3);
    const small = turn([APP], { contextWindow: 8192 });
    await htmlOf(small.req);
    expect(small.calls).toHaveLength(1);
    const made = await runTurn(turn([BRIEF, APP, "@@OK", "@@OK"]).req);
    const change = turn([edit("Add</button>", "Add one</button>")], { draft: made.draft, ask: "Rename the button", plan: false });
    await htmlOf(change.req);
    expect(change.lines).not.toContain(PROGRESS.designing);
  });
});
