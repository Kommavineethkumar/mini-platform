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
  NOTES_TRASH_ACTION, STAIN_PLACES_ACTION, cardPlacesAsks, placeOpenedSaid, placesByValue, placesCountLine, placesKey, type StainPlace,
} from "../state/stainPlaces";
import { CLICK_GUARD_MS, cardFor } from "../state/trustModel";
import { apps, contexts, islandOpen, layout, pendingRequests, reviewRequestId } from "../state/store";
import { ApprovalCardBody } from "./ApprovalCard";
import { IslandCard } from "./Island";
import { RequestReview } from "./Overlays";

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
// one call, at most once every 5 seconds, and the marks follow; the Agent is not asked again and the keyboard stays.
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
    expect(asked()).toHaveLength(1);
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
    expect(asked()).toHaveLength(1);
  });

  it("the island's count is not asked again", async () => {
    await act(() => {
      pendingRequests.value = [req()];
      presenter.value = "builtin";
      islandOpen.value = true;
      stainLabOn.value = true;
      render(h(IslandCard, {}), root);
    });
    await settle();
    expect(root.querySelectorAll(".isl-need [data-stain-places]").length).toBe(1);
    const before = [asked(), asked(NOTES_TRASH_ACTION)];
    await later(6_000);
    await back("focus");
    expect([asked(), asked(NOTES_TRASH_ACTION)]).toEqual(before);
    expect(before[0]).toHaveLength(1);
  });
});
