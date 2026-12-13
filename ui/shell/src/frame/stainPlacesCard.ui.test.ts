// @vitest-environment happy-dom
// Stain (Labs, round one hundred and sixteen): the places on Mini's own approval card and its island. Under each marked value
// the Agent had put into Mini, "The Agent put it in" and an Open for each note or file, read once per card shown, as the
// person and with the lab on, with the read-only `agent.stain.places.v1`. An Open shows the note or file and says so; it
// never decides or closes the card. The island's card says only how many ("Went into 2 notes"). Nothing extra shows with the
// lab off or on a refusal or failure, and a card or routing number is never asked about.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { AGENT_APP } from "../state/labs";
import { resetStainLabForTest, stainLabOn } from "../state/stainLab";
import { presenter } from "../state/islandWire";
import {
  NOTES_TRASH_ACTION, STAIN_PLACES_ACTION, cardPlacesAsks, keepShownOrder, placeOpenedSaid, placesByValue, placesCountLine, placesKey, type StainPlace,
} from "../state/stainPlaces";
import { CLICK_GUARD_MS, cardFor } from "../state/trustModel";
import { apps, contexts, islandOpen, layout, pendingRequests, reviewRequestId } from "../state/store";
import { ApprovalCardBody } from "./ApprovalCard";
import { IslandCard } from "./Island";
import { RequestReview } from "./Overlays";
import { PLACES_FORGOT_MS, laidAgain } from "./useStainPlaces";
import { FORGOT_HEARD_MS, createStainForgotHeard } from "./stainNotes";
import { stainForgot } from "../state/stainKeptAsk";
import { PLACES_GONE_LINE } from "../pages/requests/RequestStainPlaces";

const SITE = "harbourferries.example";
const PAGE = "refunds@claims.example";
const VALUES = [
  { kind: "address", value: PAGE, at: "to", from: [SITE] },
  { kind: "amount", value: "GBP 45.00", at: "amount", from: [SITE] },
];
const NOTE: StainPlace = { app: "notes", note: "n_ferry1", title: "Ferry refund" };
const FILE: StainPlace = { app: "editor", path: "docs/refund.md" };
const agent = { kind: "agent", runId: "run_sub", appId: AGENT_APP } as const;
const req = (o: Partial<ApprovalRequest> = {}, values: unknown[] = VALUES): ApprovalRequest => ({
  id: "req_3", kind: "action", actor: agent, appId: AGENT_APP, summary: "Send an email to refunds@claims.example",
  risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
  action: "mail.send.v1", task: "t1", detail: { input: { to: [PAGE] }, stain: { from: [SITE], foundBy: "host", values } }, ...o,
} as ApprovalRequest);

let root: HTMLElement;
const lab = { labsStain: true as boolean };
let invoke: MockInstance<typeof api.invoke>;
/** The Agent's places by value; the trash list's note ids. */
let spots: Record<string, StainPlace[]>;
let trash: string[];
let placesAnswer: (() => unknown) | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  lab.labsStain = true;
  spots = { [PAGE]: [NOTE, FILE] };
  trash = [];
  placesAnswer = undefined;
  apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
  layout.value = { ...layout.value, items: [] };
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { ...lab } : {}) as never);
  vi.spyOn(api, "requests").mockImplementation(async () => pendingRequests.value);
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    if (r.action === STAIN_PLACES_ACTION) {
      if (placesAnswer) return placesAnswer() as never;
      const values = (r.input as { values: { value: string; origin: string }[] }).values;
      return { status: "ok", output: { places: values.filter((v) => spots[v.value]).map((v) => ({ ...v, spots: spots[v.value] })) }, invocation: "i1" } as never;
    }
    if (r.action === NOTES_TRASH_ACTION) return { status: "ok", output: { notes: trash.map((id) => ({ id, title: "secret" })) }, invocation: "i2" } as never;
    return { status: "ok", output: { line: "" }, invocation: "i3" } as never;
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; reviewRequestId.value = null; contexts.value = null; apps.value = [];
  islandOpen.value = false; resetStainLabForTest();
  vi.useRealTimers(); vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 10; i++) await act(async () => { await Promise.resolve(); }); };
const open = async (r: ApprovalRequest) => {
  act(() => { render(null, root); });
  pendingRequests.value = [r]; reviewRequestId.value = r.id;
  act(() => { render(h(RequestReview, { id: r.id }), root); });
  await settle();
};
const asked = (action = STAIN_PLACES_ACTION) => invoke.mock.calls.filter(([r]) => r.action === action).map(([r]) => r.input);
const opens = () => [...document.querySelectorAll<HTMLButtonElement>(".ac-stain-values button.ac-open-place")];
const said = () => document.querySelector("[data-stain-places-said]")?.textContent ?? "";
const offerLabels = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].map((b) => b.textContent?.trim());

describe("the places' asks, merge and words", () => {
  it("asks each marked value with each of its sites, once each, never a card or routing number", () => {
    expect(cardPlacesAsks([
      { kind: "address", value: PAGE, from: [SITE, "mail.example"] },
      { kind: "address", value: PAGE, from: [SITE] },
      { kind: "card", value: "4242 4242 4242 4242", from: [SITE] },
      { kind: "routing", value: "021000021", from: [SITE] },
      { kind: "amount", value: "GBP 45.00", from: [SITE] },
    ])).toEqual([{ value: PAGE, origin: SITE }, { value: PAGE, origin: "mail.example" }, { value: "GBP 45.00", origin: SITE }]);
  });

  it("merges a value's places across its sites, in order, once each, at most three", () => {
    const got = new Map<string, StainPlace[]>([
      [placesKey(PAGE, SITE), [NOTE, FILE]],
      [placesKey(PAGE, "mail.example"), [FILE, { app: "files", path: "a.txt" }, { app: "notes", note: "n_more" }]],
      [placesKey("4242", SITE), [NOTE]],
    ]);
    const by = placesByValue(got, [
      { kind: "address", value: PAGE, from: [SITE, "mail.example"] },
      { kind: "card", value: "4242", from: [SITE] },
      { kind: "amount", value: "GBP 45.00", from: [SITE] },
    ]);
    expect([...by]).toEqual([[PAGE, [NOTE, FILE, { app: "files", path: "a.txt" }]]]);
  });

  it("lays places asked again over those shown: kept in place, new ones after, the same object when nothing changed", () => {
    const CLAIM: StainPlace = { app: "notes", note: "n_claim2", title: "Claim draft" };
    const shown = new Map([[PAGE, [NOTE, FILE]]]);
    expect(keepShownOrder(shown, new Map([[PAGE, [NOTE, FILE]]]))).toBe(shown);
    expect(keepShownOrder(shown, new Map())).toBe(shown);
    expect(keepShownOrder(undefined, new Map())).toBeUndefined();
    expect(keepShownOrder(shown, new Map([[PAGE, [CLAIM, FILE, NOTE]]]))?.get(PAGE)).toEqual([NOTE, FILE, CLAIM]);
    expect(keepShownOrder(shown, new Map([[PAGE, [{ ...NOTE, trashed: true as const }, FILE]]]))?.get(PAGE)).toEqual([{ ...NOTE, trashed: true }, FILE]);
    expect(keepShownOrder(shown, new Map([[PAGE, [FILE]]]))?.get(PAGE)).toEqual([FILE]);
    expect([...(keepShownOrder(shown, new Map([[PAGE, [NOTE, FILE]], ["GBP 45.00", [FILE]]])) ?? new Map()).keys()]).toEqual([PAGE, "GBP 45.00"]);
  });

  it("round one hundred and sixty-seven: an answer asked again with no places takes those shown away, else lays them as before", () => {
    const shown = new Map([[PAGE, [NOTE, FILE]], ["GBP 45.00", [FILE]]]);
    const none = laidAgain(shown, new Map());
    expect(none).not.toBe(shown);
    expect(none?.size).toBe(0);
    expect(laidAgain(undefined, new Map())).toBeUndefined();
    const empty = new Map<string, StainPlace[]>();
    expect(laidAgain(empty, new Map())).toBe(empty);
    expect(laidAgain(shown, new Map([[PAGE, [NOTE, FILE]], ["GBP 45.00", [FILE]]]))).toBe(shown);
    const one = laidAgain(shown, new Map([[PAGE, [FILE]]]));
    expect([...(one ?? new Map())]).toEqual([[PAGE, [FILE]]]);
    expect(laidAgain(empty, new Map([[PAGE, [NOTE]]]))?.get(PAGE)).toEqual([NOTE]);
  });

  it("says what an Open did and, on the island, only how many", () => {
    expect(placeOpenedSaid(NOTE)).toBe("Opened the note “Ferry refund” in Notes. This request still waits for your answer.");
    expect(placeOpenedSaid({ app: "notes", note: "n_x" })).toBe("Opened the note in Notes. This request still waits for your answer.");
    expect(placeOpenedSaid(FILE)).toBe("Opened refund.md in Editor. This request still waits for your answer.");
    expect(placesCountLine(new Map([[PAGE, [NOTE]], ["b", [NOTE, { app: "notes", note: "n_2" }]]]))).toBe("Went into 2 notes");
    expect(placesCountLine(new Map([[PAGE, [NOTE, FILE]], ["b", [FILE, { app: "files", path: "x.txt" }]]]))).toBe("Went into 1 note and 2 files");
    expect(placesCountLine(new Map([[PAGE, [FILE]]]))).toBe("Went into 1 file");
    expect(placesCountLine(new Map())).toBeUndefined();
  });
});

describe("the places on Mini's own card (Labs Stain)", () => {
  it("shows the Opens under the marked value they belong to, asked once as the person, with the card's choices unchanged", async () => {
    await open(req());
    const rows = [...document.querySelectorAll(".ac-stain-values > li")];
    const line = rows[0]?.querySelector("[data-stain-places]");
    expect(line?.firstElementChild?.textContent).toBe("The Agent put it in");
    expect([...(line?.querySelectorAll("button") ?? [])].map((b) => [b.textContent, b.getAttribute("aria-label"), b.title])).toEqual([
      ["Open note “Ferry refund”", "Open note “Ferry refund” in Notes", ""],
      ["Open refund.md", "Open refund.md in Editor, at docs/refund.md", "docs/refund.md"],
    ]);
    expect(rows[1]?.querySelector("[data-stain-places]")).toBeNull();
    expect(asked()).toEqual([{ values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] }]);
    expect(asked(NOTES_TRASH_ACTION)).toEqual([{ limit: 500 }]);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    // Asked once per card shown: the copies keep asking while the card is open, the places do not.
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await settle();
    expect(asked()).toHaveLength(1);
  });

  it("an Open decides nothing and keeps the card; where the shell will not open it, the line says so and the keyboard stays", async () => {
    const decide = vi.spyOn(api, "decide");
    await open(req());
    const button = opens()[0];
    act(() => { button?.focus(); button?.click(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    // Notes is not installed in this test's shell, so the shell's own open refuses.
    expect(said()).toBe("Notes could not be opened here.");
    expect(document.activeElement).toBe(button);
    expect(reviewRequestId.value).toBe("req_3");
    expect(document.querySelector(".approval-card")).not.toBeNull();
    expect(decide).not.toHaveBeenCalled();
  });

  it("a note in Trash is said to be there and is not opened", async () => {
    trash = ["n_ferry1"];
    await open(req());
    const button = opens()[0];
    expect(button?.textContent).toBe("Note “Ferry refund” is in Trash");
    act(() => { button?.click(); });
    expect(said()).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
    expect(reviewRequestId.value).toBe("req_3");
  });

  it("asks nothing and shows nothing with the lab off", async () => {
    lab.labsStain = false;
    await open(req());
    expect(document.querySelector(".ac-stain-values")).not.toBeNull();
    expect(asked()).toEqual([]);
    expect(opens()).toEqual([]);
    expect(document.querySelector("[data-stain-places-said]")).toBeNull();
  });

  it("shows nothing extra on a refusal or a failure, and never asks about a card number", async () => {
    placesAnswer = () => ({ status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i1" });
    await open(req());
    expect(opens()).toEqual([]);
    placesAnswer = () => { throw new Error("away"); };
    await open(req());
    expect(opens()).toEqual([]);
    expect(document.querySelectorAll(".ac-stain-values > li").length).toBe(2);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    invoke.mockClear();
    placesAnswer = undefined;
    await open(req({ id: "req_9" }, [{ kind: "card", value: "4242 4242 4242 4242", at: "card", from: [SITE] }]));
    expect(asked()).toEqual([]);
  });

  it("with its own open, an Open opens the place and says so, and the card stays", () => {
    const card = cardFor(req());
    const opened: StainPlace[] = [];
    act(() => { render(h(ApprovalCardBody, { card, places: { of: new Map([[PAGE, [NOTE, FILE]]]), open: (p: StainPlace) => { opened.push(p); return true; } } }), root); });
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button.ac-open-place")];
    act(() => { buttons[1]?.click(); });
    expect(opened).toEqual([FILE]);
    expect(said()).toBe("Opened refund.md in Editor. This request still waits for your answer.");
    expect(root.querySelector(".approval-card")).not.toBeNull();
  });
});

describe("the places on the island's card (Labs Stain)", () => {
  const island = async (list: ApprovalRequest[], on = true) => {
    await act(() => {
      pendingRequests.value = list;
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = on;
      render(h(IslandCard, {}), root);
    });
    await settle();
  };
  const islandLines = () => [...root.querySelectorAll(".isl-need [data-stain-places]")].map((el) => el.textContent);

  it("says how many notes and files under the hint, naming none, with no button, asked once", async () => {
    spots = { [PAGE]: [NOTE, FILE], "GBP 45.00": [{ app: "notes", note: "n_2" }] };
    await island([req()]);
    expect(islandLines()).toEqual(["Went into 2 notes and 1 file"]);
    expect(root.querySelector(".isl-need [data-stain-places] button")).toBeNull();
    expect(root.querySelector(".isl-need")?.textContent).not.toContain("Ferry refund");
    expect(asked()).toHaveLength(1);
  });

  it("says nothing with the lab off or when the Agent has no places", async () => {
    await island([req()], false);
    expect(islandLines()).toEqual([]);
    expect(asked()).toEqual([]);
    act(() => { render(null, root); });
    spots = {};
    await island([req()]);
    expect(islandLines()).toEqual([]);
  });
});

// Round one hundred and thirty-seven (round one hundred and sixteen's gap "asking again while the card stays open"): when the
// view comes back (shown again after hidden, or the window focused again), the card asks Notes' Trash again for the notes shown,
// one call, at most once every 5 seconds, and the marks follow; the keyboard stays. Since round one hundred and forty-three the
// Agent's places are asked again first (one call), and the Trash check runs on that answer.
describe("a note moved to Trash or restored while the card stays open (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async (ev: "visibilitychange" | "focus") => {
    act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
    await settle();
  };
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const allow = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].find((b) => b.textContent?.trim() === "Allow once");

  it("shown again, it asks Notes' Trash once more and marks the note, keeping the keyboard; the grant waits the guard again", async () => {
    await open(req());
    // Past the card's own first focus (the primary, once the guard lets it be pressed).
    await later(CLICK_GUARD_MS + 50);
    expect(allow()?.disabled).toBe(false);
    const file = opens()[1];
    file?.focus();
    trash = ["n_ferry1"];
    seen = "hidden";
    await back("visibilitychange");
    await later(6_000);
    seen = "visible";
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toEqual([{ limit: 500 }, { limit: 500 }]);
    expect(asked()).toHaveLength(2);
    expect(opens().map((b) => b.textContent)).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md"]);
    expect(document.activeElement).toBe(file);
    expect(allow()?.disabled).toBe(true);
    await later(CLICK_GUARD_MS);
    expect(allow()?.disabled).toBe(false);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(reviewRequestId.value).toBe("req_3");
  });

  it("focused again it finds a note restored; at most once every 5 seconds; a hidden view, the lab off or a failure change nothing", async () => {
    trash = ["n_ferry1"];
    await open(req());
    expect(opens()[0]?.textContent).toBe("Note “Ferry refund” is in Trash");
    trash = [];
    await later(4_000);
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    await later(1_000);
    seen = "hidden";
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    seen = "visible";
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(opens()[0]?.textContent).toBe("Open note “Ferry refund”");
    trash = ["n_ferry1"];
    const real = invoke.getMockImplementation();
    invoke.mockImplementation(async (r) => {
      if (r.action === NOTES_TRASH_ACTION) throw new Error("Notes is away");
      return (real as NonNullable<typeof real>)(r);
    });
    await later(6_000);
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(3);
    expect(opens()[0]?.textContent).toBe("Open note “Ferry refund”");
    lab.labsStain = false;
    await later(6_000);
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(3);
    expect(opens()[0]?.textContent).toBe("Open note “Ferry refund”");
    // The Agent asked with the first read and each time the view came back with the lab on (round one hundred and forty-three).
    expect(asked()).toHaveLength(3);
  });

  // Round one hundred and forty-six: the island's count is asked again too, the same way as the card.
  it("the island's count is asked again with the card's ask, the Agent once and then Notes' Trash", async () => {
    await act(() => {
      pendingRequests.value = [req()];
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = true;
      render(h(IslandCard, {}), root);
    });
    await settle();
    expect(root.querySelectorAll(".isl-need [data-stain-places]").length).toBe(1);
    expect(asked()).toHaveLength(1);
    await later(6_000);
    await back("focus");
    expect(asked()).toHaveLength(2);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
  });
});

// Round one hundred and forty-three (round one hundred and thirty-seven's gap "asking the Agent's places again on the card"):
// when the view comes back, the card asks the Agent's places again (one `agent.stain.places.v1` call for the card, then the
// Trash check on its answer), within the same 5 seconds, so a note or file the run wrote while the card was up shows. A place
// already shown keeps its place, a new one comes after, the keyboard stays, and a change waits the guard again. With the lab
// off, a hidden view or a failed or odd answer the rows stay as they are; an answer older than one shown is dropped.
describe("a place the run wrote while the card stays open (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async (ev: "visibilitychange" | "focus" = "focus") => {
    act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
    await settle();
  };
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const allow = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].find((b) => b.textContent?.trim() === "Allow once");
  const texts = () => opens().map((b) => b.textContent);
  const rowOpens = () => [...document.querySelectorAll<HTMLElement>(".ac-stain-values > li")].map((li) => li.querySelectorAll(".ac-open-place").length);
  const CLAIM: StainPlace = { app: "notes", note: "n_claim2", title: "Claim draft" };
  const SHEET: StainPlace = { app: "files", path: "money/claims.csv" };

  it("shown again, asks the Agent once more and then Notes' Trash; a new place comes after the others, the keyboard stays", async () => {
    await open(req());
    await later(CLICK_GUARD_MS + 50);
    expect(allow()?.disabled).toBe(false);
    const file = opens()[1];
    file?.focus();
    // The Agent answers newest first; the new note was written while the card was up, and the amount went into a file.
    spots = { [PAGE]: [CLAIM, NOTE, FILE], "GBP 45.00": [SHEET] };
    trash = ["n_claim2"];
    seen = "hidden";
    await back("visibilitychange");
    await later(6_000);
    seen = "visible";
    await back("visibilitychange");
    expect(asked()).toEqual([
      { values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] },
      { values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] },
    ]);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Note “Claim draft” is in Trash", "Open claims.csv"]);
    expect(rowOpens()).toEqual([3, 1]);
    expect(opens()[1]).toBe(file);
    expect(document.activeElement).toBe(file);
    expect(allow()?.disabled).toBe(true);
    await later(CLICK_GUARD_MS);
    expect(allow()?.disabled).toBe(false);
    expect(offerLabels()).toEqual(["Don't allow", "Allow once"]);
    expect(reviewRequestId.value).toBe("req_3");
  });

  it("a card with no places yet shows them once the run wrote one; the same answer again changes nothing and arms nothing", async () => {
    spots = {};
    await open(req());
    expect(opens()).toHaveLength(0);
    await later(CLICK_GUARD_MS + 50);
    spots = { [PAGE]: [FILE] };
    await later(5_000);
    await back();
    expect(texts()).toEqual(["Open refund.md"]);
    expect(allow()?.disabled).toBe(true);
    await later(CLICK_GUARD_MS + 50);
    const before = opens()[0];
    await later(5_000);
    await back();
    expect(asked()).toHaveLength(3);
    expect(opens()[0]).toBe(before);
    expect(allow()?.disabled).toBe(false);
  });

  it("asks at most once every 5 seconds, the first read counting, and not while hidden or with the lab off", async () => {
    await open(req());
    spots = { [PAGE]: [CLAIM, NOTE, FILE] };
    await later(4_000);
    await back();
    expect(asked()).toHaveLength(1);
    await later(1_000);
    seen = "hidden";
    await back();
    expect(asked()).toHaveLength(1);
    seen = "visible";
    await back();
    expect(asked()).toHaveLength(2);
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Claim draft”"]);
    await back();
    expect(asked()).toHaveLength(2);
    lab.labsStain = false;
    spots = { [PAGE]: [SHEET] };
    await later(6_000);
    await back();
    expect(asked()).toHaveLength(2);
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Claim draft”"]);
  });

  // Round one hundred and sixty-seven: an answer with no places at all now takes them away (below), so it is not here.
  it("a failure, a refusal, an odd answer or Notes away leaves the rows as they are", async () => {
    trash = ["n_ferry1"];
    await open(req());
    const shown = ["Note “Ferry refund” is in Trash", "Open refund.md"];
    expect(texts()).toEqual(shown);
    trash = [];
    const answers: (() => unknown)[] = [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { nothing: true }, invocation: "i1" }),
    ];
    for (const a of answers) {
      placesAnswer = a;
      await later(6_000);
      await back();
      expect(texts()).toEqual(shown);
    }
    expect(asked()).toHaveLength(4);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    placesAnswer = undefined;
    spots = { [PAGE]: [CLAIM, NOTE, FILE] };
    const real = invoke.getMockImplementation();
    invoke.mockImplementation(async (r) => {
      if (r.action === NOTES_TRASH_ACTION) throw new Error("Notes is away");
      return (real as NonNullable<typeof real>)(r);
    });
    await later(6_000);
    await back();
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(texts()).toEqual(shown);
  });

  it("drops an answer older than one already shown, the first read's too", async () => {
    let release: (() => void) | undefined;
    const slow = (answer: unknown) => () => new Promise((resolve) => { release = () => resolve(answer); });
    const answer = (list: StainPlace[]) => ({ status: "ok", output: { places: [{ value: PAGE, origin: SITE, spots: list }] }, invocation: "i1" });
    // The first read is slow; the view comes back and that answer shows first.
    placesAnswer = slow(answer([NOTE]));
    await open(req());
    const first = release;
    placesAnswer = () => answer([NOTE, FILE]);
    await later(6_000);
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    await act(async () => { first?.(); });
    await settle();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    // Two asks again: the later answers first, the earlier is dropped.
    placesAnswer = slow(answer([NOTE]));
    await later(6_000);
    await back();
    const earlier = release;
    placesAnswer = () => answer([CLAIM, NOTE, FILE]);
    await later(6_000);
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Claim draft”"]);
    await act(async () => { earlier?.(); });
    await settle();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Claim draft”"]);
  });

  it("where the place the keyboard was on goes, the keyboard stays in its row, or on the list", async () => {
    spots = { [PAGE]: [NOTE, FILE], "GBP 45.00": [SHEET] };
    await open(req());
    await later(CLICK_GUARD_MS + 50);
    opens()[1]?.focus();
    spots = { [PAGE]: [NOTE], "GBP 45.00": [SHEET] };
    await later(5_000);
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open claims.csv"]);
    expect(document.activeElement).toBe(opens()[0]);
    opens()[1]?.focus();
    spots = { [PAGE]: [NOTE] };
    await later(6_000);
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”"]);
    expect(document.activeElement).toBe(document.querySelector(".ac-stain-values"));
    expect(reviewRequestId.value).toBe("req_3");
  });
});

// Round one hundred and sixty-seven (round one hundred and sixty-four's gap): a place forgotten elsewhere while the card stays
// open. An answer asked again that went through and gives a value none takes that value's places away, as a first open with
// none shows them; a failure leaves them; the keyboard stays in the row or on the list; the status line is untouched.
describe("a place forgotten elsewhere while the card stays open (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async () => { act(() => { window.dispatchEvent(new Event("focus")); }); await settle(); };
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const texts = () => opens().map((b) => b.textContent);
  const rows = () => [...document.querySelectorAll<HTMLElement>(".ac-stain-values > li")];
  const SHEET: StainPlace = { app: "files", path: "money/claims.csv" };

  it("an answer with no places takes a value's last Opens away, its rows and the status line kept; a later answer shows them again", async () => {
    await open(req());
    const lines = rows().map((li) => li.querySelector("span")?.textContent);
    const button = opens()[0];
    act(() => { button?.click(); });
    await later(10);
    const line = said();
    expect(line).toBe("Notes could not be opened here.");
    spots = {};
    await later(6_000);
    await back();
    expect(opens()).toHaveLength(0);
    expect(document.querySelector(".ac-stain-places")).toBeNull();
    expect(rows().map((li) => li.querySelector("span")?.textContent)).toEqual(lines);
    expect(said()).toBe(line);
    expect(reviewRequestId.value).toBe("req_3");
    spots = { [PAGE]: [FILE] };
    await later(6_000);
    await back();
    expect(texts()).toEqual(["Open refund.md"]);
  });

  it("a failure, a refusal or an odd answer leaves the last places; an older answer with none is dropped", async () => {
    await open(req());
    const shown = ["Open note “Ferry refund”", "Open refund.md"];
    for (const a of [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { places: "none" }, invocation: "i1" }),
    ]) {
      placesAnswer = a;
      await later(6_000);
      await back();
      expect(texts()).toEqual(shown);
    }
    let release: (() => void) | undefined;
    placesAnswer = () => new Promise((resolve) => { release = () => resolve({ status: "ok", output: { places: [] }, invocation: "i1" }); });
    await later(6_000);
    await back();
    const earlier = release;
    placesAnswer = undefined;
    await later(6_000);
    await back();
    await act(async () => { earlier?.(); });
    await settle();
    expect(texts()).toEqual(shown);
  });

  it("one of two places goes with the other kept; then the other value's last place goes, the first value's kept", async () => {
    spots = { [PAGE]: [NOTE, FILE], "GBP 45.00": [SHEET] };
    await open(req());
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open claims.csv"]);
    spots = { [PAGE]: [FILE], "GBP 45.00": [SHEET] };
    await later(6_000);
    await back();
    expect(texts()).toEqual(["Open refund.md", "Open claims.csv"]);
    spots = { [PAGE]: [FILE] };
    await later(6_000);
    await back();
    expect(texts()).toEqual(["Open refund.md"]);
    expect(rows()[1]?.querySelector(".ac-open-place")).toBeNull();
  });

  it("where the Open the keyboard was on goes with the last places, the keyboard goes to the list", async () => {
    await open(req());
    await later(CLICK_GUARD_MS + 50);
    opens()[1]?.focus();
    spots = {};
    await later(6_000);
    await back();
    expect(opens()).toHaveLength(0);
    expect(document.activeElement).toBe(document.querySelector(".ac-stain-values"));
  });
});

// Round one hundred and seventy-six (round one hundred and seventy-three's gap "the same words on Mini's own approval card"):
// once an answer asked again took the card's last places away, one muted line under the values says so in Requests' words,
// describing the list the keyboard lands on; it goes once an answer lists a place again. A card that never showed a place,
// one value's places going while another's stay, a failure or a refusal, and the lab off show no line.
describe("the card says its places went (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async () => { act(() => { window.dispatchEvent(new Event("focus")); }); await settle(); };
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const gone = () => document.querySelector<HTMLElement>(".approval-card [data-stain-places-gone]");
  const list = () => document.querySelector<HTMLElement>(".ac-stain-values");
  const SHEET: StainPlace = { app: "files", path: "money/claims.csv" };

  it("the line's words name no value, site, note, path or id", () => {
    for (const bit of [PAGE, SITE, "GBP", "Ferry", "refund.md", "docs/", "n_", "req_"]) expect(PLACES_GONE_LINE).not.toContain(bit);
  });

  it("no line while places show; once the last go, the muted line under the values describes the list; it goes when a place comes back", async () => {
    await open(req());
    expect(opens()).toHaveLength(2);
    expect(gone()).toBeNull();
    expect(list()?.getAttribute("aria-describedby")).toBeNull();
    await later(CLICK_GUARD_MS + 50);
    opens()[0]?.focus();
    const before = said();
    spots = {};
    await later(6_000);
    await back();
    const line = gone();
    expect(line?.textContent).toBe(PLACES_GONE_LINE);
    expect(line?.classList.contains("ac-stain-places-gone")).toBe(true);
    expect(line?.querySelector("button, a")).toBeNull();
    expect(line?.id).toBeTruthy();
    expect(list()?.getAttribute("aria-describedby")).toBe(line?.id);
    expect(document.activeElement).toBe(list());
    expect(said()).toBe(before);
    expect(document.querySelectorAll(".ac-stain-values > li")).toHaveLength(2);
    expect(offerLabels().length).toBeGreaterThan(0);
    spots = { [PAGE]: [FILE] };
    await later(6_000);
    await back();
    expect(opens().map((b) => b.textContent)).toEqual(["Open refund.md"]);
    expect(gone()).toBeNull();
    expect(list()?.getAttribute("aria-describedby")).toBeNull();
  });

  it("one value's places going while another's stay shows no line; the line comes once the last go", async () => {
    spots = { [PAGE]: [NOTE], "GBP 45.00": [SHEET] };
    await open(req());
    spots = { "GBP 45.00": [SHEET] };
    await later(6_000);
    await back();
    expect(opens().map((b) => b.textContent)).toEqual(["Open claims.csv"]);
    expect(gone()).toBeNull();
    spots = {};
    await later(6_000);
    await back();
    expect(gone()?.textContent).toBe(PLACES_GONE_LINE);
  });

  it("a failure, a refusal or an odd answer shows no line and leaves the places", async () => {
    await open(req());
    for (const a of [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { places: "none" }, invocation: "i1" }),
    ]) {
      placesAnswer = a;
      await later(6_000);
      await back();
      expect(opens()).toHaveLength(2);
      expect(gone()).toBeNull();
    }
  });

  it("a card that never showed a place says nothing, asked again or not; with the lab off there is no line", async () => {
    spots = {};
    await open(req());
    expect(gone()).toBeNull();
    await later(6_000);
    await back();
    expect(opens()).toHaveLength(0);
    expect(gone()).toBeNull();
    lab.labsStain = false;
    spots = { [PAGE]: [NOTE] };
    await open(req());
    expect(list()).not.toBeNull();
    expect(opens()).toHaveLength(0);
    expect(gone()).toBeNull();
    spots = {};
    await later(6_000);
    await back();
    expect(gone()).toBeNull();
  });
});

// Round one hundred and forty-six (round one hundred and forty-three's gap "the island's count asked again"): when the view
// comes back while the island's card stays open, its count asks the Agent's places again the same way as Mini's own card
// (`rereadStainPlaces`), at most once every 5 seconds with the first read counting, an older answer dropped. Only the count's
// words change: the line stays words only, the keyboard stays where it was, the request's buttons are the same. With the lab
// off, a hidden view, or a failed, refused or odd answer, no places or Notes away, the count stays as it is.
describe("the island's count asked again when the view comes back (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async (ev: "visibilitychange" | "focus" = "focus") => {
    act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
    await settle();
  };
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const island = async () => {
    await act(() => {
      pendingRequests.value = [req()];
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = true;
      render(h(IslandCard, {}), root);
    });
    await settle();
  };
  const countEls = () => [...root.querySelectorAll<HTMLElement>(".isl-need [data-stain-places]")];
  const count = () => countEls().map((el) => el.textContent);
  const needButtons = () => [...root.querySelectorAll<HTMLButtonElement>(".isl-need button")].map((b) => b.textContent?.trim());
  const CLAIM: StainPlace = { app: "notes", note: "n_claim2", title: "Claim draft" };
  const SHEET: StainPlace = { app: "files", path: "money/claims.csv" };

  it("shown again, asks the Agent once more with the request's values and then Notes' Trash; only the count's words change", async () => {
    await island();
    expect(count()).toEqual(["Went into 1 note and 1 file"]);
    const line = countEls()[0];
    const buttons = needButtons();
    const review = [...root.querySelectorAll<HTMLButtonElement>(".isl-need button")].find((b) => b.textContent?.trim() === "Review");
    review?.focus();
    expect(document.activeElement).toBe(review);
    spots = { [PAGE]: [CLAIM, NOTE, FILE], "GBP 45.00": [SHEET] };
    seen = "hidden";
    await back("visibilitychange");
    await later(6_000);
    seen = "visible";
    await back("visibilitychange");
    expect(asked()).toEqual([
      { values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] },
      { values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] },
    ]);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(count()).toEqual(["Went into 2 notes and 2 files"]);
    expect(countEls()[0]).toBe(line);
    expect(root.querySelector(".isl-need [data-stain-places] button")).toBeNull();
    expect(root.querySelector(".isl-need")?.textContent).not.toContain("Claim draft");
    expect(needButtons()).toEqual(buttons);
    expect(document.activeElement).toBe(review);
    expect(islandOpen.value).toBe(true);
    expect(reviewRequestId.value).toBeNull();
  });

  it("an island with no count yet shows one once the run wrote a place; the same answer again changes nothing", async () => {
    spots = {};
    await island();
    expect(count()).toEqual([]);
    spots = { [PAGE]: [FILE] };
    await later(5_000);
    await back();
    expect(count()).toEqual(["Went into 1 file"]);
    const line = countEls()[0];
    await later(5_000);
    await back();
    expect(asked()).toHaveLength(3);
    expect(countEls()[0]).toBe(line);
    expect(count()).toEqual(["Went into 1 file"]);
  });

  it("asks at most once every 5 seconds, the first read counting, and not while hidden or with the lab off", async () => {
    await island();
    spots = { [PAGE]: [CLAIM, NOTE, FILE] };
    await later(4_000);
    await back();
    expect(asked()).toHaveLength(1);
    await later(1_000);
    seen = "hidden";
    await back();
    expect(asked()).toHaveLength(1);
    seen = "visible";
    await back();
    expect(asked()).toHaveLength(2);
    expect(count()).toEqual(["Went into 2 notes and 1 file"]);
    await back();
    expect(asked()).toHaveLength(2);
    lab.labsStain = false;
    spots = { [PAGE]: [SHEET] };
    await later(6_000);
    await back();
    expect(asked()).toHaveLength(2);
    expect(count()).toEqual(["Went into 2 notes and 1 file"]);
  });

  // Round one hundred and sixty-seven: an answer with no places at all now takes the count away (below), so it is not here.
  it("a failure, a refusal, an odd answer or Notes away leaves the count as it is", async () => {
    await island();
    const shown = ["Went into 1 note and 1 file"];
    expect(count()).toEqual(shown);
    const answers: (() => unknown)[] = [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { nothing: true }, invocation: "i1" }),
    ];
    for (const a of answers) {
      placesAnswer = a;
      await later(6_000);
      await back();
      expect(count()).toEqual(shown);
    }
    expect(asked()).toHaveLength(4);
    placesAnswer = undefined;
    spots = { [PAGE]: [CLAIM, NOTE, FILE] };
    const real = invoke.getMockImplementation();
    invoke.mockImplementation(async (r) => {
      if (r.action === NOTES_TRASH_ACTION) throw new Error("Notes is away");
      return (real as NonNullable<typeof real>)(r);
    });
    await later(6_000);
    await back();
    expect(asked()).toHaveLength(5);
    expect(count()).toEqual(shown);
  });

  it("drops an answer older than one already shown, the first read's too", async () => {
    let release: (() => void) | undefined;
    const slow = (answer: unknown) => () => new Promise((resolve) => { release = () => resolve(answer); });
    const answer = (list: StainPlace[]) => ({ status: "ok", output: { places: [{ value: PAGE, origin: SITE, spots: list }] }, invocation: "i1" });
    placesAnswer = slow(answer([NOTE]));
    await island();
    const first = release;
    placesAnswer = () => answer([NOTE, FILE]);
    await later(6_000);
    await back();
    expect(count()).toEqual(["Went into 1 note and 1 file"]);
    await act(async () => { first?.(); });
    await settle();
    expect(count()).toEqual(["Went into 1 note and 1 file"]);
    placesAnswer = slow(answer([NOTE]));
    await later(6_000);
    await back();
    const earlier = release;
    placesAnswer = () => answer([CLAIM, NOTE, FILE]);
    await later(6_000);
    await back();
    expect(count()).toEqual(["Went into 2 notes and 1 file"]);
    await act(async () => { earlier?.(); });
    await settle();
    expect(count()).toEqual(["Went into 2 notes and 1 file"]);
  });

  it("asks nothing again once the island's card is closed", async () => {
    await island();
    expect(asked()).toHaveLength(1);
    await act(() => { islandOpen.value = false; render(null, root); });
    await later(6_000);
    await back();
    expect(asked()).toHaveLength(1);
  });
});

// Round one hundred and sixty-seven: the island's count follows an answer asked again with none, or with fewer places.
describe("the island's count after a place forgotten elsewhere (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async () => { act(() => { window.dispatchEvent(new Event("focus")); }); await settle(); };
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const island = async () => {
    await act(() => {
      pendingRequests.value = [req()];
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = true;
      render(h(IslandCard, {}), root);
    });
    await settle();
  };
  const count = () => [...root.querySelectorAll<HTMLElement>(".isl-need [data-stain-places]")].map((el) => el.textContent);

  it("one of two places going lowers the count; an answer with none takes it away; a failure leaves it; a later answer shows it", async () => {
    await island();
    expect(count()).toEqual(["Went into 1 note and 1 file"]);
    spots = { [PAGE]: [FILE] };
    await later(6_000);
    await back();
    expect(count()).toEqual(["Went into 1 file"]);
    placesAnswer = () => { throw new Error("The Agent is away"); };
    await later(6_000);
    await back();
    expect(count()).toEqual(["Went into 1 file"]);
    placesAnswer = undefined;
    spots = {};
    await later(6_000);
    await back();
    expect(count()).toEqual([]);
    expect(root.querySelector(".isl-need")).not.toBeNull();
    spots = { [PAGE]: [NOTE] };
    await later(6_000);
    await back();
    expect(count()).toEqual(["Went into 1 note"]);
  });
});

// Round one hundred and seventy-nine (round one hundred and seventy-six's gap "a word from the Agent when a place is
// forgotten"): a Forget that went through (the Agent's memory sheet's `stain.forgot`, or a Forget or Undo in What Stain kept)
// asks the Agent's places again at once while the card, the island's card or Requests stays in front, without the view coming
// back and within the 5 seconds; a burst asks once, a hidden view asks once it comes back, the lab off asks nothing.
describe("a Forget heard while the card stays open (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  beforeEach(() => {
    seen = "visible";
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const later = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await settle(); };
  const word = async () => { act(() => { stainForgot(); }); await later(PLACES_FORGOT_MS + 10); };
  const texts = () => opens().map((b) => b.textContent);
  const gone = () => document.querySelector<HTMLElement>(".approval-card [data-stain-places-gone]");
  const list = () => document.querySelector<HTMLElement>(".ac-stain-values");

  it("a Forget asks again at once, within the 5 seconds and with no focus; the last places go and the card says so", async () => {
    await open(req());
    await later(CLICK_GUARD_MS + 50);
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md"]);
    opens()[0]?.focus();
    const before = said();
    spots = { [PAGE]: [FILE] };
    await word();
    expect(asked()).toHaveLength(2);
    expect(texts()).toEqual(["Open refund.md"]);
    expect(document.activeElement).toBe(opens()[0]);
    spots = {};
    await word();
    expect(asked()).toHaveLength(3);
    expect(opens()).toHaveLength(0);
    expect(document.activeElement).toBe(list());
    expect(gone()?.textContent).toBe(PLACES_GONE_LINE);
    expect(said()).toBe(before);
    expect(document.querySelectorAll(".ac-stain-values > li")).toHaveLength(2);
    expect(reviewRequestId.value).toBe("req_3");
    expect(offerLabels().length).toBeGreaterThan(0);
  });

  it("the Agent's word through Mini's window asks again; a word from another app's frame asks nothing", async () => {
    await open(req());
    spots = {};
    const heard = createStainForgotHeard({ tell: stainForgot });
    expect(heard.heard({ appId: "dev.mini.notes" })).toBe(false);
    await later(FORGOT_HEARD_MS + PLACES_FORGOT_MS + 20);
    expect(asked()).toHaveLength(1);
    expect(heard.heard({ appId: AGENT_APP })).toBe(true);
    await later(FORGOT_HEARD_MS + PLACES_FORGOT_MS + 20);
    expect(asked()).toHaveLength(2);
    expect(opens()).toHaveLength(0);
    heard.stop();
  });

  it("a burst of words asks once, and an Undo's word brings the places back", async () => {
    await open(req());
    spots = {};
    act(() => { stainForgot(); stainForgot(); stainForgot(); });
    await later(PLACES_FORGOT_MS + 10);
    expect(asked()).toHaveLength(1 + 1);
    expect(opens()).toHaveLength(0);
    spots = { [PAGE]: [NOTE] };
    await word();
    expect(asked()).toHaveLength(3);
    expect(texts()).toEqual(["Open note “Ferry refund”"]);
    expect(gone()).toBeNull();
  });

  it("a word while hidden asks nothing; shown again it asks once, even within the 5 seconds", async () => {
    await open(req());
    spots = {};
    seen = "hidden";
    await word();
    expect(asked()).toHaveLength(1);
    expect(opens()).toHaveLength(2);
    seen = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(asked()).toHaveLength(2);
    expect(opens()).toHaveLength(0);
    act(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
    expect(asked()).toHaveLength(2);
  });

  it("a failure, a refusal or an odd answer leaves the places; with the lab off nothing is asked; a closed card asks nothing", async () => {
    await open(req());
    for (const a of [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { places: "none" }, invocation: "i1" }),
    ]) {
      placesAnswer = a;
      await word();
      expect(opens()).toHaveLength(2);
      expect(gone()).toBeNull();
    }
    placesAnswer = undefined;
    const n = asked().length;
    lab.labsStain = false;
    resetStainLabForTest();
    spots = {};
    await word();
    expect(asked()).toHaveLength(n);
    expect(opens()).toHaveLength(2);
    lab.labsStain = true;
    act(() => { reviewRequestId.value = null; render(null, root); });
    await word();
    expect(asked()).toHaveLength(n);
  });

  it("the island's count follows the word too", async () => {
    await act(() => {
      pendingRequests.value = [req()];
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = true;
      render(h(IslandCard, {}), root);
    });
    await settle();
    const count = () => [...root.querySelectorAll<HTMLElement>(".isl-need [data-stain-places]")].map((el) => el.textContent);
    expect(count()).toEqual(["Went into 1 note and 1 file"]);
    spots = { [PAGE]: [FILE] };
    await word();
    expect(count()).toEqual(["Went into 1 file"]);
    spots = {};
    await word();
    expect(count()).toEqual([]);
    expect(root.querySelector(".isl-need")).not.toBeNull();
  });
});
