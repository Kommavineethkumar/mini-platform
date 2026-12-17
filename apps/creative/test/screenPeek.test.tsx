// @vitest-environment happy-dom
// The screen in the session (Trail, Labs; docs/design/trail.md "The screen in the session"): a review session that Builder sent
// the app's screen to shows one quiet line, "The app's screen", collapsed by default. Opened, it is a small read-only sketch of
// the app in page order: headings as text, buttons as pills, fields as outlined boxes, each read out with its kind. Parts that
// are new since the session was first shown the app carry "New". Lab off, another kind of session, or no screen: nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({ settings: { labsTrail: true } as Record<string, unknown>, listeners: new Set<(s: unknown) => void>() }));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      get settings() { return fx.settings; },
      on: (ev: string, cb: (s: unknown) => void) => { if (ev === "settings") fx.listeners.add(cb); return () => { fx.listeners.delete(cb); }; },
    },
  };
});
import { appOutlineId, type AppOutline, type ScreenWords } from "../src/model";
import { keptScreen, newParts, PEEK_LABEL, peekOpen, ScreenPeek } from "../src/ScreenPeek";
import { markLooked } from "../src/peekSince";

const OUTLINE = { title: "Tally", groups: [{ title: "Headings", items: ["Tally"] }, { title: "Buttons", items: ["Add one"] }, { title: "Fields", items: ["Name"] }] };
const SCREEN: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Add one" }, { k: "button", t: "Reset" }];
const kept = (o: Partial<AppOutline> = {}): { id: string; value: unknown } => ({ id: appOutlineId("builder"), value: { t: "outline", app: "builder", outline: OUTLINE, at: 1, screen: SCREEN, ...o } });
const people = { id: "c1", value: { t: "card", text: "Make it bigger", lane: "good", by: { id: "u_asha", name: "Asha Rao" }, at: 2 } };

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.settings = { labsTrail: true }; localStorage.clear(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const toggle = () => root.querySelector<HTMLButtonElement>("button.screen-peek-toggle");
const parts = () => [...root.querySelectorAll<HTMLElement>(".screen-peek-part")];
async function show(entries: { id: string; value: unknown }[], o: { kind?: "review" | "brainstorm"; session?: string } = {}) {
  await act(() => { render(<ScreenPeek session={o.session ?? "s1"} kind={o.kind ?? "review"} entries={entries} />, root); });
}

describe("ScreenPeek", () => {
  it("is one quiet, collapsed line with a plain, accessible name", async () => {
    await show([people, kept()]);
    const b = toggle();
    expect(b?.tagName).toBe("BUTTON");
    expect(b?.getAttribute("type")).toBe("button");
    expect(b?.textContent).toBe(PEEK_LABEL);
    expect(b?.getAttribute("aria-expanded")).toBe("false");
    expect(b?.getAttribute("title")).toBe("A sketch of Tally as Builder last sent it");
    expect(root.querySelector(".screen-peek-card")).toBeNull();
    expect(root.querySelectorAll("button")).toHaveLength(1);
  });

  it("opens a read-only sketch of the app in page order: each part drawn and read out by its kind", async () => {
    await show([people, kept()]);
    await act(() => { toggle()?.click(); });
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    const card = root.querySelector(".screen-peek-card");
    expect(card?.tagName).toBe("FIGURE");
    expect(card?.getAttribute("aria-label")).toBe("Sketch of Tally");
    expect(root.querySelector(".screen-peek-app")?.textContent).toBe("Tally");
    expect(parts().map((p) => [p.className, p.querySelector(".screen-peek-words")?.textContent])).toEqual([
      ["screen-peek-part heading", "Tally"], ["screen-peek-part field", "Name"], ["screen-peek-part button", "Add one"], ["screen-peek-part button", "Reset"],
    ]);
    expect(parts().map((p) => p.querySelector(".sr-only")?.textContent)).toEqual(["Heading: ", "Field: ", "Button: ", "Button: "]);
    // Read only: nothing in the sketch can be pressed or typed in.
    expect(card?.querySelectorAll("button, input, a, [tabindex]")).toHaveLength(0);
    // Only the app's own words: no person.
    expect(root.textContent).not.toContain("Asha");
    await act(() => { toggle()?.click(); });
    expect(root.querySelector(".screen-peek-card")).toBeNull();
  });

  it("remembers that it was opened, per session, on this device", async () => {
    await show([kept()], { session: "s1" });
    await act(() => { toggle()?.click(); });
    expect(peekOpen("s1")).toBe(true);
    await act(() => render(null, root));
    await show([kept()], { session: "s1" });
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    await show([kept()], { session: "s2" });
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(peekOpen("s2")).toBe(false);
  });

  it("shows the new screen after Builder's Update, marking the parts that are new since this person last looked", async () => {
    await show([kept()]);
    await act(() => { toggle()?.click(); });
    expect(root.querySelectorAll(".screen-peek-new")).toHaveLength(0);
    markLooked("s1", SCREEN);
    const later: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "button", t: "Sign up" }, { k: "field", t: "Name" }, { k: "button", t: "Add one" }];
    await show([kept({ outline: { ...OUTLINE, groups: [...OUTLINE.groups, { title: "More", items: ["Sign up"] }] }, base: OUTLINE, screen: later })]);
    expect(parts().map((p) => p.querySelector(".screen-peek-words")?.textContent)).toEqual(["Tally", "Sign up", "Name", "Add one"]);
    expect(parts().map((p) => p.querySelector(".screen-peek-new")?.textContent ?? "")).toEqual(["", "New", "", ""]);
  });

  it("nothing when the lab is off (followed live), for another kind of session, or with no screen kept", async () => {
    fx.settings = {};
    await show([kept()]);
    expect(root.innerHTML).toBe("");
    fx.settings = { labsTrail: true };
    await act(() => { for (const cb of fx.listeners) cb(fx.settings); });
    expect(toggle()).not.toBeNull();
    await act(() => { for (const cb of fx.listeners) cb({}); });
    expect(root.innerHTML).toBe("");
    await act(() => { for (const cb of fx.listeners) cb({ labsTrail: true }); });
    await show([kept()], { kind: "brainstorm" });
    expect(root.innerHTML).toBe("");
    await show([kept({ screen: undefined })]);
    expect(root.innerHTML).toBe("");
    await show([people]);
    expect(root.innerHTML).toBe("");
    // A kept entry with anything but the app's words is not shown.
    await show([kept({ screen: [{ k: "button", t: "Go", by: "Asha" }] as never })]);
    expect(root.innerHTML).toBe("");
  });
});

describe("what the peek reads", () => {
  it("finds the kept screen strictly, and marks as new only what is not in what the session was first shown (its name or its parts)", () => {
    expect(keptScreen([people, kept()])?.screen).toEqual(SCREEN);
    expect(keptScreen([{ id: "c9", value: kept().value }])).toBeNull();
    expect(newParts({}, SCREEN)).toEqual([false, false, false, false]);
    expect(newParts({ base: { title: "Tally", groups: [{ title: "Buttons", items: ["Add one"] }] } }, SCREEN)).toEqual([false, true, false, true]);
    expect(newParts({ base: { title: "Counter", groups: [{ title: "Buttons", items: ["Add one"] }] } }, SCREEN)).toEqual([true, true, false, true]);
    // A part cut to fit matches the longer words it was cut from.
    const long = "Send the weekly report to everyone on the team before Friday";
    expect(newParts({ base: { title: "T", groups: [{ title: "Buttons", items: [`${long} noon`] }] } }, [{ k: "button", t: `${long.slice(0, 59)}…` }])).toEqual([false]);
  });
});
