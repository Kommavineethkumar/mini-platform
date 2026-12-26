// @vitest-environment happy-dom
// Quick style (Labs `labsLook`, docs/design/builder-look.md): how a look is written into the app's style, the frame's live
// preview of it, and the stage's Style panel.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { sanitize } from "../src/core/app/sanitize";
import { ACCENTS, applyLook, bootLook, lookAsk, lookModelAsk, lookOn, lookVars, onAccent, readLook, TYPES } from "../src/core/look";
import { applyStyle } from "../src/core/app/look";
import { buildAppDoc } from "../src/core/preview";
import type { AppDraft, Draft } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";

const SYSTEM = TYPES[0].value;
const SERIF = TYPES[2].value;
const TEAL = ACCENTS[2].value;

const PAGE = `<!doctype html>
<html><head><style>
:root { --page: #f8f8fa; --accent: #6d5efc; --accent-soft: rgba(109, 94, 252, .12); --on-accent: #ffffff; }
@media (prefers-color-scheme: dark) { :root:not(.light) { --page: #0f0f12; --accent: #8b7dff; } }
body { font-family: ${SYSTEM}; background: var(--page); }
button { font-family: ${SYSTEM}; }
code { font-family: ui-monospace, monospace; }
</style></head>
<body><h1>Habits</h1><script>const css = "--accent: red; font-family: x";</script></body></html>`;

describe("writing a look into the app", () => {
  it("is off unless the Builder setting says so", () => {
    expect(lookOn(undefined)).toBe(false);
    expect(lookOn({ labsLook: true })).toBe(true);
  });

  it("reads the accent and type the app has now", () => {
    expect(readLook(PAGE)).toMatchObject({ accent: "#6d5efc", type: "System" });
    expect(readLook("<p>no style</p>")).toEqual({ accent: null, font: null, type: null });
  });

  it("changes every accent, light and dark, with its soft colour and text colour, and nothing in the script", () => {
    const got = applyLook(PAGE, { accent: TEAL });
    if (!("html" in got)) throw new Error("expected a page");
    expect(got.html).toContain(`--accent: ${TEAL};`);
    expect(got.html).toContain(`--accent: ${TEAL}; } }`);
    expect(got.html).not.toContain("#8b7dff");
    expect(got.html).toContain(`--accent-soft: color-mix(in srgb, ${TEAL} 12%, transparent)`);
    expect(got.html).toContain("--on-accent: #ffffff");
    expect(got.html).toContain('const css = "--accent: red; font-family: x"');
    expect(got.html).toContain("--page: #f8f8fa");
  });

  it("changes the base typeface everywhere it is used, and leaves code in its own font", () => {
    const got = applyLook(PAGE, { font: SERIF });
    if (!("html" in got)) throw new Error("expected a page");
    expect(got.html).toContain(`body { font-family: ${SERIF};`);
    expect(got.html).toContain(`button { font-family: ${SERIF}; }`);
    expect(got.html).toContain("code { font-family: ui-monospace, monospace; }");
    expect(readLook(got.html).type).toBe("Serif");
  });

  it("says which part it cannot find instead of guessing", () => {
    expect(applyLook("<style>body { color: red }</style>", { accent: TEAL, font: SERIF })).toEqual({ miss: ["accent", "font"] });
  });

  it("picks dark text on a light accent and white on a strong one", () => {
    expect(onAccent("#6d5efc")).toBe("#ffffff");
    expect(onAccent("#ffd60a")).toBe("#18181b");
    expect(lookVars({ accent: "red" })).toEqual({});
    expect(lookVars({ accent: TEAL })["--on-accent"]).toBe("#ffffff");
  });

  it("names the step by the choices, and spells the change out for the model", () => {
    expect(lookAsk({ accent: TEAL, font: SERIF })).toBe("Change the style: Teal accent, Serif type");
    expect(lookAsk({ accent: "#123456" })).toBe("Change the style: #123456 accent");
    expect(lookModelAsk({ accent: TEAL })).toContain("--accent variable");
  });

  it("puts the style listener in the preview only when asked, and never in the smoke run", () => {
    const marker = 'd.type !== "look"';
    expect(buildAppDoc(PAGE, { theme: "light" }, "c1")).not.toContain(marker);
    expect(buildAppDoc(PAGE, { theme: "light", look: true }, "c1")).toContain(marker);
    expect(buildAppDoc(PAGE, { theme: "light", look: true, smoke: "function(){}" }, "c1")).not.toContain(marker);
  });
});

describe("the typeface of an app held to Mini's own", () => {
  const made = sanitize("<!doctype html><html><head><style>h1 { font-family: Impact }</style></head><body><h1>Habits</h1></body></html>").html;
  const keep = (html: string, look: Parameters<typeof applyLook>[1]) => {
    const got = applyLook(html, look);
    if (!("html" in got)) throw new Error("expected a page");
    return got.html;
  };

  it("writes one rule that outranks the theme bridge, which the sanitizer keeps", () => {
    expect(made).toContain("body{font-family:var(--font)!important}");
    expect(readLook(made)).toMatchObject({ font: null, type: null });
    const serif = keep(made, { font: SERIF });
    expect(serif).toContain(`html body h3 { font-family: ${SERIF} !important; }`);
    expect(readLook(serif).type).toBe("Serif");
    expect(sanitize(serif).html).toContain(`html body h3 { font-family: ${SERIF} !important; }`);
    expect(readLook(sanitize(serif).html).type).toBe("Serif");
  });

  it("a new app says the colour that was picked, not the shade it is written in", () => {
    const app = applyStyle(made, { layout: "focus", accent: "blue", density: "regular", display: "sans" });
    expect(readLook(app).accent).not.toBe(ACCENTS[2].value);
    for (const s of ACCENTS) expect(readLook(sanitize(keep(app, { accent: s.value })).html).accent).toBe(s.value);
  });

  it("changes that rule the next time, and System takes it away", () => {
    const mono = keep(keep(made, { font: SERIF }), { font: TYPES[3].value });
    expect(mono.match(/html body h3/g)).toHaveLength(1);
    expect(readLook(mono).type).toBe("Mono");
    expect(keep(mono, { font: SYSTEM })).toBe(made);
  });

  it("gives an app with no style of its own one", () => {
    const bare = sanitize("<!doctype html><html><head></head><body><h1>Habits</h1></body></html>").html;
    const serif = keep(bare, { font: SERIF });
    expect(readLook(sanitize(serif).html).type).toBe("Serif");
  });
});

describe("the live style inside the preview", () => {
  it("shows a look on the page and puts the app's own back, and takes nothing that could break out of a value", () => {
    const parent = {};
    const win = { document, parent, addEventListener: window.addEventListener.bind(window) } as unknown as Window;
    bootLook(win, { channel: "c9" });
    const cmd = (body: object) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c9", type: "look", ...body }, source: parent as unknown as Window }));
    cmd({ vars: lookVars({ accent: TEAL }), font: SERIF });
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe(TEAL);
    expect(document.head.textContent).toContain("html body h1");
    expect(document.head.textContent).toContain("Georgia");
    cmd({ vars: { "--accent": "red; } body { display: none", color: "red" } });
    expect(document.documentElement.style.getPropertyValue("--accent")).toBe("");
    expect(document.documentElement.style.getPropertyValue("color")).toBe("");
    expect(document.head.textContent).not.toContain("html body h1");
  });
});

describe("the stage's Style", () => {
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); document.body.innerHTML = ""; });

  const app: AppDraft = {
    html: PAGE, header: { name: "Habits" } as AppDraft["header"], turns: [{ id: "a", at: 1, ask: "habits", sha: "s1", status: "done", fixes: 0, added: [] }],
    head: 0, snapshots: { s1: PAGE },
  };
  const draft: Draft = { ...draftOf("focus"), app };
  const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name || b.getAttribute("aria-label") === name);
  function stage(look?: { onKeep: (l: unknown) => void; busy?: boolean }) {
    act(() => {
      render(h(AppStage, {
        draft, theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(), ...(look ? { look } : {}),
      }), root);
    });
  }

  it("shows no Style while the lab is off", () => {
    stage();
    expect(button("Style")).toBeUndefined();
  });

  it("starts from the app's own accent, and Keep hands over only what changed", async () => {
    const onKeep = vi.fn();
    stage({ onKeep });
    await act(async () => { button("Style")?.click(); });
    expect(button("Violet")?.getAttribute("aria-pressed")).toBe("true");
    expect(button("Keep")?.disabled).toBe(true);
    await act(async () => { button("Teal")?.click(); });
    expect(button("Teal")?.getAttribute("aria-pressed")).toBe("true");
    await act(async () => { button("Keep")?.click(); });
    expect(onKeep).toHaveBeenCalledWith({ accent: TEAL });
    expect(button("Keep")).toBeUndefined();
  });

  it("keeps nothing on Cancel", async () => {
    const onKeep = vi.fn();
    stage({ onKeep });
    await act(async () => { button("Style")?.click(); });
    await act(async () => { button("Coral")?.click(); });
    await act(async () => { button("Cancel")?.click(); });
    expect(onKeep).not.toHaveBeenCalled();
    expect(button("Keep")).toBeUndefined();
  });

  it("waits while a change runs", () => {
    stage({ onKeep: vi.fn(), busy: true });
    expect(button("Style")?.disabled).toBe(true);
  });
});
