// @vitest-environment happy-dom
// One calm line (Trail, Labs; ui/AroundThisApp.tsx): the Trail path, the notes that came back and "an older version" read as one
// strip under the app's name. At most one action, by priority (Update, else Read, else nothing); the other item stays a plain
// count. What a press said lives in one polite live region in the strip, never as a row of its own. Narrow: two lines, the path
// first. One motion, and none with reduced motion or in a hidden frame.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyFrameHidden } from "@mini/kit";
import type { HomeNote } from "../src/core/feedback";
import { behindShort, type InStepTo } from "../src/core/inStep";
import { AroundThisApp, stripAsk, type AroundThisAppProps } from "../src/ui/AroundThisApp";
import type { Said } from "../src/ui/BoardInStep";

const NOTES: HomeNote[] = [
  { key: "canvas:n1", from: "canvas", text: "Make it say Join free", part: "Sign up", at: 30, place: { title: "Launch tracker" } },
  { key: "canvas:n2", from: "canvas", text: "Too many headings", at: 10, place: { title: "Launch tracker" } },
  { key: "creative:n9", from: "creative", text: "Sort the list by date", at: 20, place: { title: "Review: Launch tracker" } },
];

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); document.documentElement.setAttribute("data-motion", "full"); });
afterEach(() => { render(null, root); root.remove(); document.documentElement.removeAttribute("data-motion"); applyFrameHidden(false); });

type Over = Partial<Omit<AroundThisAppProps, "inStep">> & { behind?: boolean; to?: InStepTo[]; said?: Said | null };
function props(o: Over = {}): AroundThisAppProps & { onUpdate: ReturnType<typeof vi.fn> } {
  const onUpdate = vi.fn();
  const { behind = false, to = ["canvas"], said = null, ...rest } = o;
  return { notes: [], onChange: vi.fn(), onDone: vi.fn(), onLater: vi.fn(), onUndo: vi.fn(), inStep: { behind, to, said, busy: false, onUpdate }, onUpdate, ...rest };
}
const draw = async (p: AroundThisAppProps) => { await act(async () => { render(h(AroundThisApp, p), root); }); };
const strip = () => root.querySelector<HTMLElement>("section.bd-around");
const acts = () => [...(strip()?.querySelectorAll<HTMLButtonElement>(".bd-around-row .bd-around-act") ?? [])];
const said = () => strip()?.querySelector<HTMLElement>(".bd-around-said");

describe("One calm line: which one thing the strip asks for", () => {
  it("an older version beats notes, notes beat nothing", () => {
    expect(stripAsk(true, 4)).toBe("update");
    expect(stripAsk(true, 0)).toBe("update");
    expect(stripAsk(false, 4)).toBe("read");
    expect(stripAsk(false, 0)).toBeNull();
  });

  it("with both, Update is the one action and the notes stay a quiet count that still opens the list", async () => {
    await draw(props({ notes: NOTES, behind: true }));
    expect(acts().map((b) => b.textContent)).toEqual(["Update"]);
    expect(acts()[0]?.getAttribute("aria-label")).toBe("Update the board");
    // Never a primary push button in the strip's line, and never two actions.
    expect(strip()?.querySelectorAll(".bd-around-row .btn.primary")).toHaveLength(0);
    const count = strip()?.querySelector<HTMLButtonElement>("button.bd-around-count");
    expect(count?.classList.contains("bd-around-act")).toBe(false);
    expect(count?.className).toContain("mini-linkbtn-muted");
    expect(count?.textContent).toContain("3 notes");
    expect(strip()?.querySelector(".bd-around-row")?.textContent).toContain(`3 notes${"3 notes came back: 2 from the board, 1 from the review session"}${behindShort(["canvas"])}Update`);
    await act(async () => { count?.click(); });
    expect(count?.getAttribute("aria-expanded")).toBe("true");
    expect(root.querySelectorAll("#bd-feedback-list li")).toHaveLength(3);
  });

  it("with notes only, Read is the one action, and with nothing the strip takes no room", async () => {
    await draw(props({ notes: NOTES }));
    expect(acts().map((b) => b.textContent)).toEqual(["Read"]);
    expect(acts()[0]?.getAttribute("aria-describedby")).toBe("bd-around-notes");
    expect(root.querySelector("#bd-around-notes")?.textContent).toContain("3 notes came back");
    expect(strip()?.hasAttribute("data-empty")).toBe(false);
    await draw(props());
    expect(acts()).toHaveLength(0);
    expect(strip()?.hasAttribute("data-empty")).toBe(true);
    // The live region is still there, so what comes later is heard.
    expect(said()?.getAttribute("role")).toBe("status");
  });

  it("the path sits first, and on a narrow window the strip takes its two-line form", async () => {
    await draw(props({ path: h("nav", { class: "mini-trail" }, "Creative › Builder"), notes: NOTES }));
    const row = strip()?.querySelector(".bd-around-row");
    expect([...(row?.children ?? [])].map((c) => c.className)).toEqual(["bd-around-path", "bd-around-side"]);
    expect(strip()?.classList.contains("bd-around-narrow")).toBe(false);
    await draw(props({ path: h("nav", { class: "mini-trail" }, "Creative › Builder"), notes: NOTES, narrow: true }));
    expect(strip()?.classList.contains("bd-around-narrow")).toBe(true);
  });
});

describe("One calm line: what a press said, in one live region", () => {
  it("Marked done and Updated share the one polite region in the line; no row of their own", async () => {
    const at = Date.now();
    await draw(props({ notes: NOTES.slice(1), after: { key: "canvas:n1", from: "canvas", marked: true }, said: { text: "Board updated: 1 new.", ok: true, at } }));
    const region = said();
    expect(strip()?.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(region?.closest(".bd-around-row")).toBeTruthy();
    expect(region?.textContent).toBe("Board updated: 1 new.Marked done. Canvas will show it was changed.Undo");
    // The section is the line (and the list, when open): nothing else.
    expect([...(strip()?.children ?? [])].map((c) => c.className)).toEqual(["bd-around-row"]);
    const undo = region?.querySelector<HTMLButtonElement>(".bd-feedback-undo");
    expect(undo?.classList.contains("bd-around-act")).toBe(false);
  });

  it("a place that could not be reached is said in the region, in place of the short words, and Update stays", async () => {
    const p = props({ behind: true, to: ["creative"], said: { text: "Creative isn't open. Open it and try again.", ok: false, at: 1 } });
    await draw(p);
    expect(said()?.textContent).toBe("Creative isn't open. Open it and try again.");
    expect(strip()?.querySelector(".bd-around-words")).toBeNull();
    expect(acts().map((b) => b.getAttribute("aria-label"))).toEqual(["Update the review session"]);
    await act(async () => { acts()[0]?.click(); });
    expect(p.onUpdate).toHaveBeenCalledTimes(1);
  });
});

describe("One calm line: one motion", () => {
  it("fresh notes' marks arrive a beat apart; with reduced motion, or in a hidden frame, nothing moves", async () => {
    await draw(props({ notes: NOTES }));
    expect(strip()?.hasAttribute("data-still")).toBe(false);
    expect([...root.querySelectorAll<HTMLElement>(".bd-feedback-mark")].map((m) => m.style.getPropertyValue("--fb-i"))).toEqual(["0", "1"]);
    render(null, root);
    document.documentElement.setAttribute("data-motion", "reduced");
    await draw(props({ notes: NOTES }));
    expect(strip()?.hasAttribute("data-still")).toBe(true);
    expect(root.querySelectorAll("[data-arriving]")).toHaveLength(0);
    render(null, root);
    document.documentElement.setAttribute("data-motion", "full");
    applyFrameHidden(true);
    await draw(props({ notes: NOTES }));
    expect(strip()?.hasAttribute("data-still")).toBe(true);
    expect(root.querySelectorAll("[data-arriving]")).toHaveLength(0);
  });
});
