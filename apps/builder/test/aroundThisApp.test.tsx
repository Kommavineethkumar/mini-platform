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
    // Asking the review session is the lowest: only with no notes and nothing behind.
    expect(stripAsk(true, 0, true)).toBe("update");
    expect(stripAsk(false, 4, true)).toBe("read");
    expect(stripAsk(false, 0, true)).toBe("ask");
    expect(stripAsk(false, 0, false)).toBeNull();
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

  it("a place that gave no answer is said in the region, in place of the short words, and Update stays", async () => {
    const p = props({ behind: true, to: ["creative"], said: { text: "Creative review not confirmed", hint: "Creative didn't answer. Open it and press Update again.", ok: false, at: 1 } });
    await draw(p);
    // The kit's words on screen; what to do in the title and read out after them.
    expect(said()?.querySelector(".ell")?.textContent).toBe("Creative review not confirmed");
    expect(said()?.querySelector(".bd-around-msg")?.getAttribute("title")).toBe("Creative review not confirmed. Creative didn't answer. Open it and press Update again.");
    expect(said()?.textContent).toBe("Creative review not confirmed. Creative didn't answer. Open it and press Update again.");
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

describe("One calm line: ask the session before any note came back", () => {
  const asking = (o: Partial<NonNullable<AroundThisAppProps["ask"]>> = {}) => ({ busy: false, onAsk: vi.fn(async () => true), ...o });
  const field = () => root.querySelector<HTMLInputElement>("#bd-ask-in");

  it("with no notes and a session that takes questions, \"Ask\" is the one action; without one, nothing", async () => {
    await draw(props({ ask: asking() }));
    expect(acts().map((b) => b.textContent)).toEqual(["Ask"]);
    expect(acts()[0]?.getAttribute("aria-label")).toBe("Ask the review session");
    await draw(props({ ask: asking({ places: ["canvas"], chosen: ["canvas"] }) }));
    expect(acts()[0]?.getAttribute("aria-label")).toBe("Ask the board");
    expect(field()).toBeNull();
    await draw(props({ ask: null }));
    expect(acts()).toHaveLength(0);
    // Notes or an older version win; the field is then at the top of the list as before.
    await draw(props({ ask: asking(), notes: NOTES }));
    expect(acts().map((b) => b.textContent)).toEqual(["Read"]);
    await draw(props({ ask: asking(), behind: true }));
    expect(acts().map((b) => b.textContent)).toEqual(["Update"]);
  });

  it("opens with just the field, the focus in it, and a plain line; Escape closes and gives the focus back", async () => {
    await draw(props({ ask: asking() }));
    const act0 = acts()[0];
    await act(async () => { act0?.click(); });
    await act(async () => { await new Promise((r) => requestAnimationFrame(r)); });
    expect(act0?.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(field());
    expect(root.querySelector(".bd-ask-none")?.textContent).toBe("No notes yet.");
    expect(root.querySelector("#bd-feedback-list")).toBeNull();
    await act(async () => { field()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(acts()[0]);
    expect(acts()[0]?.getAttribute("aria-expanded")).toBe("false");
  });

  it("questions sent and not yet answered stand under the field as \"Waiting for answers\", newest first", async () => {
    const questions = [
      { id: "nq1", text: "Is the tour too long?", at: 1 },
      { id: "nq2", text: "Should sign-up come first?", at: 2 },
      { id: "nq3", text: "Answered already?", at: 3, answered: true as const },
    ];
    await draw(props({ ask: asking(), questions }));
    await act(async () => { acts()[0]?.click(); });
    const waiting = root.querySelector<HTMLElement>("#bd-feedback-list .bd-ask-waiting");
    expect(waiting?.querySelector(".bd-ask-heading")?.textContent).toBe("Waiting for answers");
    expect([...(waiting?.querySelectorAll("[data-waiting] .bd-ask-text") ?? [])].map((q) => q.textContent)).toEqual(["Should sign-up come first?", "Is the tour too long?"]);
    // Each says where it went.
    expect([...(waiting?.querySelectorAll("[data-waiting] .bd-ask-where") ?? [])].map((q) => q.textContent)).toEqual(["In the review session", "In the review session"]);
    // Waiting questions are not notes: no buttons, and the strip still says nothing came back.
    expect(waiting?.querySelectorAll("button")).toHaveLength(0);
    // A question with an answer in the list is no longer waiting; it heads its answers instead.
    const answer: HomeNote = { key: "creative:a1", from: "creative", text: "Yes, first", at: 5, answers: "nq2", place: { title: "Review: Launch tracker" } };
    await draw(props({ ask: asking(), questions, notes: [answer] }));
    expect([...root.querySelectorAll("[data-waiting] .bd-ask-text")].map((q) => q.textContent)).toEqual(["Is the tour too long?"]);
    expect(root.querySelector('[data-question="nq2"] .bd-ask-heading')?.textContent).toBe("Should sign-up come first? · 1 answer");
  });
});

describe("Ask the board too: waiting questions say where they went", () => {
  it("one question asked in both places waits once, \"On the board and in the review session\"; asked on the board only, \"On the board\"", async () => {
    const asking = { busy: false, onAsk: vi.fn(async () => true), places: ["canvas", "creative"] as const, chosen: ["canvas", "creative"] as const };
    const questions = [
      { id: "nq1", text: "Is the tour too long?", at: 1 },
      { id: "n0123456789abcdef", text: "Is the tour too long?", at: 1, to: "canvas" as const },
      { id: "n1111111111111111", text: "Bigger buttons?", at: 2, to: "canvas" as const },
    ];
    await draw(props({ ask: { ...asking, places: [...asking.places], chosen: [...asking.chosen] }, questions }));
    await act(async () => { acts()[0]?.click(); });
    const rows = [...root.querySelectorAll<HTMLElement>("[data-waiting]")];
    expect(rows.map((r) => r.querySelector(".bd-ask-text")?.textContent)).toEqual(["Bigger buttons?", "Is the tour too long?"]);
    expect(rows.map((r) => r.querySelector(".bd-ask-where")?.textContent)).toEqual(["On the board", "On the board and in the review session"]);
  });
});
