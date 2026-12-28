// @vitest-environment happy-dom
// Defects found on a seeded run (finished, failed, long, tool calls) in round 2 of the visual pass.
import { readFileSync } from "node:fs";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Markdown } from "../src/ui/markdown";

/** Narrows a lookup the test has already established; throws rather than letting `null` flow on. */
const present = <T,>(value: T): NonNullable<T> => {
  if (value === null || value === undefined) throw new Error("expected a value");
  return value as NonNullable<T>;
};

const css = readFileSync("src/ui/agent.css", "utf8");
const rule = (selector: string) => {
  const at = css.indexOf(`${selector} {`);
  expect(at, `no rule for ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
};
const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));

describe("code blocks", () => {
  it("keeps the language badge and the copy button in their own gutter, not over the code that scrolls under them", async () => {
    await act(() => { render(<Markdown text={"```ts\nconst a = 1;\n```"} />, root); });
    const wrap = present(root.querySelector(".md-pre-wrap"));
    const tools = present(wrap.querySelector(".md-pre-tools"));
    expect(tools.querySelector(".md-lang")?.textContent).toBe("ts");
    expect(tools.querySelector(".md-copy")).not.toBeNull();
    expect(tools.parentElement).toBe(wrap);
    expect(present(wrap.querySelector("pre")).contains(tools)).toBe(false);
    expect(rule(".md-pre-wrap")).toContain("display: flex");
    expect(rule(".md-pre")).toContain("min-width: 0");
  });
  it("draws the language badge at 0.75 opacity or more (0.6 measured 4.38:1 in the light scheme)", () => {
    expect(readFileSync("src/ui/markdown.tsx", "utf8")).toMatch(/opacity: 0\.75/);
  });
});

describe("targets", () => {
  it("gives the steps toggle and the fork breadcrumb a 24px target (they measured 18px and 23px)", () => {
    expect(rule(".steps-toggle")).toContain("min-height: var(--hit-sm, 24px)");
    expect(rule(".ag-fork-badge")).toContain("min-height: var(--hit-sm, 24px)");
  });
});

describe("command palette", () => {
  it("keeps the search box at its 44px height when the list is long (a flex column shrank it to 17px and jammed the text against the top edge)", () => {
    const r = rule(".ag-palette-input");
    expect(r).toContain("flex: none");
    expect(r).toContain("height: 44px");
    expect(r).toContain("box-sizing: border-box");
  });
});

describe("Bot Studio targets", () => {
  it("gives the Advanced disclosure and the per-app 'Show actions' toggle a 24px target", () => {
    expect(rule(".bot-advanced-summary")).toContain("min-height: var(--hit-sm, 24px)");
    expect(readFileSync("src/ui/bots/bot-studio.css", "utf8")).toMatch(/\.bsx-more \{[^}]*min-height: var\(--hit-sm, 24px\)/);
  });
});

describe("composer menus", () => {
  it("keeps a menu that opens near a pane edge inside the window", () => {
    const src = readFileSync("src/ui/Composer.tsx", "utf8");
    expect(src).toContain("translateX(");
    expect(src).toContain('maxWidth: "calc(100vw - 16px)"');
  });
});

describe("palette rows", () => {
  it("names a label that is cut short with an ellipsis in a tooltip", () => {
    const src = readFileSync("src/ui/CommandPalette.tsx", "utf8");
    expect(src).toContain('<span class="t" title={cmd.label}');
    expect(src).toContain('title={cmd.sub}');
  });
});

describe("narrow panes", () => {
  it("lets a long fork origin shrink with an ellipsis instead of widening the pane (the badge ran 29px past a 378px window)", () => {
    expect(readFileSync("src/ui/map/Directions.tsx", "utf8")).toContain('<span class="ag-fork-name">{origin.title}</span>');
    expect(rule(".ag-fork-name")).toContain("text-overflow: ellipsis");
    expect(rule(".ag-fork-badge")).toContain("max-width: 100%");
  });
  it("draws the menu sub-lines in the secondary ink (the muted ink measured 4.21:1 on the dark popup)", () => {
    expect(rule(".mrow .s")).toContain("var(--ink2)");
  });
});

describe("states", () => {
  it("draws every Agent focus ring in the kit's ring colour (a segmented control showed an orange ring beside kit buttons' blue one)", () => {
    expect(css).toMatch(/\.diff-scroll:focus-visible \{ outline: 2px solid var\(--focus-ring\)/);
    expect(css).not.toMatch(/focus-visible[^{]*\{[^}]*var\(--agent\)/);
  });
  it("lets the steps toggle show a hover plate: its colour and background come from the stylesheet, not inline", () => {
    expect(readFileSync("src/ui/parts.tsx", "utf8")).not.toMatch(/const headToggle[^\n]*(color|background)/);
    expect(rule(".steps-toggle:hover")).toContain("background: var(--hover)");
  });
});

describe("create flow styling", () => {
  it("loads the stylesheet that draws the scope picker from the picker itself (the create flow showed it unstyled: icon above the field, default grey buttons)", () => {
    expect(readFileSync("src/ui/bots/ScopePicker.tsx", "utf8")).toContain('import "./bot-studio.css";');
  });
});

describe("inspector", () => {
  it("fits the five section tabs in the 320px panel and keeps the open tab in view when the row scrolls (Context was cut to 'Conte')", () => {
    // Run, "Agents · 1" with its dot, Plan, Changes and Files come to about 258px at this gap; the row is 269px.
    expect(rule(".ag-insp-tabs .mini-tabs")).toContain("gap: var(--sp-25)");
    const src = readFileSync("src/ui/Inspector.tsx", "utf8");
    expect(src).toContain("function InspectorTabs");
    expect(src).toContain("scrollIntoView");
  });

  it("draws no stub of a tab the row's edge cuts (Files read as a faded 'File', or 'F' beside the Agents dot)", async () => {
    // The mask is opaque to the last whole tab and clear from where the cut one begins, measured per edge.
    expect(rule('.ag-insp-tabrow[data-cut="end"] .mini-tabs')).toContain("linear-gradient(to right, black calc(100% - var(--ag-tabs-end-full)), transparent calc(100% - var(--ag-tabs-end-cut)))");
    expect(rule('.ag-insp-tabrow[data-cut="start"] .mini-tabs')).toContain("linear-gradient(to left, black calc(100% - var(--ag-tabs-start-full)), transparent calc(100% - var(--ag-tabs-start-cut)))");
    expect(rule('.ag-insp-tabrow[data-cut="both"] .mini-tabs')).toContain("transparent var(--ag-tabs-start-cut), black var(--ag-tabs-start-full), black calc(100% - var(--ag-tabs-end-full)), transparent calc(100% - var(--ag-tabs-end-cut))");
    const { tabRowCuts } = await import("../src/ui/Inspector");
    // Five tabs, gap 10: the 269px row shows them all whole; the sixth starts past the edge, so nothing is cut.
    const row = ([[0, 25], [35, 77], [122, 28], [160, 56], [226, 32], [268, 60], [338, 54]] as const).map(([left, width]) => ({ left, width }));
    expect(tabRowCuts(0, 269, row)).toEqual({ startCut: 0, startFull: 0, endCut: 1, endFull: 11 });
    // Narrower: the edge cuts Files 20px in, so it is not drawn at all (clear from its start); Changes ends whole.
    expect(tabRowCuts(0, 246, row)).toEqual({ startCut: 0, startFull: 0, endCut: 20, endFull: 30 });
    // Scrolled to the end: Changes is cut by the start edge and hidden; Files is the first one drawn.
    expect(tabRowCuts(200, 192, row)).toEqual({ startCut: 16, startFull: 26, endCut: 0, endFull: 0 });
    // Everything fits: no cut at either edge.
    expect(tabRowCuts(0, 400, row)).toEqual({ startCut: 0, startFull: 0, endCut: 0, endFull: 0 });
  });

  it("shows the overflow chevron only on an edge that cuts a tab, beside the last whole tab, and runs the underline the full width", async () => {
    const { tabRowCuts, tabRowMore, TAB_CUE_ROOM } = await import("../src/ui/Inspector");
    const row = [[0, 25], [35, 77], [122, 28], [160, 56], [226, 32], [268, 60], [338, 54]].map(([left = 0, width = 0]) => ({ left, width }));
    const five = row.slice(0, 5);
    // Every tab whole: no cue on either side, and nothing reserved for one.
    expect(tabRowMore(0, 269, five)).toBe("");
    expect(tabRowMore(0, 258, five)).toBe("");
    expect(tabRowCuts(0, 269, five, TAB_CUE_ROOM)).toEqual({ startCut: 0, startFull: 0, endCut: 0, endFull: 0 });
    // One more tab starting 1px inside the edge: the end cuts it, Files stays whole with the cue's room after it.
    expect(tabRowMore(0, 269, row)).toBe("end");
    expect(tabRowCuts(0, 269, row, TAB_CUE_ROOM)).toEqual({ startCut: 0, startFull: 0, endCut: 1, endFull: 11 });
    // Too little room past the last whole tab for the cue: that tab is hidden too, so the cue never covers a tab.
    expect(tabRowCuts(0, 264, row, TAB_CUE_ROOM)).toEqual({ startCut: 0, startFull: 0, endCut: 38, endFull: 48 });
    expect(tabRowMore(200, 192, row)).toBe("start");
    expect(tabRowMore(100, 150, row)).toBe("both");
    // The cue is laid over the row (absolute), next to the last whole tab, so it takes no width and the row never jumps.
    const end = rule('.ag-insp-tabrow:is([data-cut="end"], [data-cut="both"])::after');
    expect(end).toContain("left: calc(100% - var(--ag-tabs-end-full) + var(--sp-1))");
    expect(rule(".ag-insp-tabrow::before, .ag-insp-tabrow::after")).toContain("position: absolute");
    expect(rule(".ag-insp-tabrow")).toContain("position: relative");
    // The underline is the whole head's (tabs and the close button), not the masked tab list's, so it runs the
    // inspector's full width, under the close button too.
    expect(rule(".ag-insp-head")).toContain("box-shadow: inset 0 calc(-1 * var(--bw)) 0 var(--hair)");
    expect(rule(".ag-insp-tabs")).not.toContain("box-shadow");
    expect(readFileSync("src/ui/Inspector.tsx", "utf8")).toMatch(/class="ag-insp-head"[^>]*data-mini-region="inspector\/tabs"/);
    expect(rule(".ag-insp-tabs .mini-tabs")).toContain("box-shadow: none");
    // The kit's own fade (its 2px-slack data-more-x) is off here: one measure drives the mask and the cue.
    expect(rule(".ag-insp-tabs .mini-tabs[data-more-x]")).toContain("mask-image: none");
    const src = readFileSync("src/ui/Inspector.tsx", "utf8");
    expect(src).toContain("row.dataset.cut = more");
  });
});
describe("step rows", () => {
  it("shows the whole step title on hover when a narrow pane cuts it", () => {
    expect(readFileSync("src/ui/parts.tsx", "utf8")).toMatch(/<span class="t" title=\{`\$\{title\}/);
  });
});

describe("failed run box", () => {
  it("lets the box under the artwork carry the only danger wash (the kit's ErrorNote paints its own inline, so the stack showed a seam at Retry)", () => {
    expect(css).toMatch(/\.ag-art-thread \.run-failed > :first-child \{ background: transparent !important; \}/);
  });
});

describe("Bot Studio tone presets", () => {
  it("keeps the five tone segments inside their card (they ran 33px past it at 1440, over the next card)", () => {
    expect(readFileSync("src/ui/BotStudio.tsx", "utf8")).toContain('<div class="ag-seg-fit"><Segmented kind="choice" label="Tone preset"');
    const studio = readFileSync("src/ui/bots/bot-studio.css", "utf8");
    expect(studio).toMatch(/\.ag-seg-fit \{[^}]*max-width: 100%;[^}]*overflow-x: auto/);
    expect(studio).toMatch(/\.ag-seg-fit \.mini-seg > button \{[^}]*padding: 0 var\(--sp-1\)/);
  });
});
