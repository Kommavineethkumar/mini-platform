// @vitest-environment happy-dom
// Labs Stain on the Requests page (round one hundred and nineteen, round one hundred and sixteen's gap "in Requests"): under a
// waiting stained request's details, the marked values the Agent had put into Mini, each with "The Agent put it in" and an
// Open for each note or file, read once per request shown, as the person and with the lab on, with the read-only
// `agent.stain.places.v1`. An Open shows the note or file and says so; it never answers the request. Nothing shows with the
// lab off, on a refusal or failure, for a decided request or a question, and a card or routing number is never asked about.
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";
import { api } from "../../api/client";
import { AGENT_APP } from "../../state/labs";
import { resetStainLabForTest, stainLabOn } from "../../state/stainLab";
import { NOTES_TRASH_ACTION, STAIN_PLACES_ACTION, type StainPlace } from "../../state/stainPlaces";
import { apps, pendingRequests } from "../../state/store";
import { RequestsPage } from "../requests";
import { PLACES_GONE_LINE, RequestStainPlaces, asksStainPlaces } from "../requests/RequestStainPlaces";
import { PLACES_FORGOT_MS } from "../../frame/useStainPlaces";
import { stainForgot } from "../../state/stainKeptAsk";

const SITE = "harbourferries.example";
const PAGE = "refunds@claims.example";
const VALUES = [
  { kind: "address", value: PAGE, at: "to", from: [SITE] },
  { kind: "amount", value: "GBP 45.00", at: "amount", from: [SITE] },
  { kind: "card", value: "•••• 4242", at: "card", from: [SITE] },
];
const NOTE: StainPlace = { app: "notes", note: "n_ferry1", title: "Ferry refund" };
const FILE: StainPlace = { app: "editor", path: "docs/refund.md" };
const req = (id: string, o: Partial<ApprovalRequest> = {}, values: unknown[] = VALUES): ApprovalRequest => ({
  id, kind: "action", action: "mail.send.v1", actor: { kind: "agent", runId: "run_42", appId: AGENT_APP }, summary: `Send the claim ${id}`,
  detail: { input: { to: PAGE }, stain: { from: [SITE], foundBy: "host", values } }, risk: "medium", status: "pending", limits: {},
  createdAt: Date.now(), expiresAt: Date.now() + 10 * 60_000, routedTo: "user", ...o,
} as ApprovalRequest);

let root: HTMLElement;
const lab = { labsStain: true as boolean };
let list: ApprovalRequest[];
let spots: Record<string, StainPlace[]>;
let trash: string[];
let placesAnswer: (() => unknown) | undefined;
let invoke: MockInstance<typeof api.invoke>;
beforeEach(() => {
  lab.labsStain = true;
  spots = { [PAGE]: [NOTE, FILE], "•••• 4242": [{ app: "notes", note: "n_card" }] };
  trash = [];
  placesAnswer = undefined;
  list = [req("req_a")];
  apps.value = [{ id: AGENT_APP, version: "1", manifest: { name: "Agent" }, enabled: true } as never];
  vi.spyOn(api, "settings").mockImplementation(async (id: string) => (id === AGENT_APP ? { ...lab } : {}) as never);
  vi.spyOn(api, "requests").mockImplementation(async () => list);
  invoke = vi.spyOn(api, "invoke").mockImplementation(async (r) => {
    if (r.action === STAIN_PLACES_ACTION) {
      if (placesAnswer) return placesAnswer() as never;
      const values = (r.input as { values: { value: string; origin: string }[] }).values;
      return { status: "ok", output: { places: values.filter((v) => spots[v.value]).map((v) => ({ ...v, spots: spots[v.value] })) }, invocation: "i1" } as never;
    }
    if (r.action === NOTES_TRASH_ACTION) return { status: "ok", output: { notes: trash.map((id) => ({ id, title: "secret" })) }, invocation: "i2" } as never;
    return { status: "ok", output: {}, invocation: "i3" } as never;
  });
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => {
  act(() => { render(null, root); }); root.remove();
  pendingRequests.value = []; apps.value = [];
  resetStainLabForTest(); stainLabOn.value = false;
  vi.restoreAllMocks();
});

const flush = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (on = true) => {
  stainLabOn.value = on;
  act(() => { render(h(RequestsPage, { navigate() {}, openApp() {}, toast() {} }), root); });
  await flush();
};
const asked = (action = STAIN_PLACES_ACTION) => invoke.mock.calls.filter(([r]) => r.action === action).map(([r]) => r.input);
const opens = () => [...root.querySelectorAll<HTMLButtonElement>(".req-stain-places button.req-open-place")];
const said = () => root.querySelector("[data-stain-places-said]")?.textContent ?? "";

describe("where the Agent put a request's marked values, on the Requests page (Labs Stain)", () => {
  it("lists only the values with places, with their Opens, asked once as the person and never for a card number", async () => {
    await mount();
    const items = [...root.querySelectorAll(".req-stain-places li")];
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).toContain(`Marked: ${PAGE} in to, from ${SITE}`);
    const line = items[0]?.querySelector("[data-stain-places]");
    expect(line?.firstElementChild?.textContent).toBe("The Agent put it in");
    expect(opens().map((b) => [b.textContent, b.getAttribute("aria-label"), b.title])).toEqual([
      ["Open note “Ferry refund”", "Open note “Ferry refund” in Notes", ""],
      ["Open refund.md", "Open refund.md in Editor, at docs/refund.md", "docs/refund.md"],
    ]);
    expect(asked()).toEqual([{ values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] }]);
    expect(asked(NOTES_TRASH_ACTION)).toEqual([{ limit: 500 }]);
    // The list's rows still name no value.
    for (const r of root.querySelectorAll("button.row")) expect(r.innerHTML).not.toContain(PAGE);
    // Read once per request shown: the page's every-second clock does not ask again.
    await act(async () => { await new Promise((r) => setTimeout(r, 1_100)); });
    await flush();
    expect(asked()).toHaveLength(1);
  });

  it("an Open answers nothing; where the shell will not open it, the line says so and the keyboard stays", async () => {
    const decide = vi.spyOn(api, "decide");
    await mount();
    const button = opens()[0];
    act(() => { button?.focus(); button?.click(); });
    await flush();
    // Notes is not installed in this test's shell, so the shell's own open refuses.
    expect(said()).toBe("Notes could not be opened here.");
    expect(document.activeElement).toBe(button);
    expect(decide).not.toHaveBeenCalled();
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Allow once")).toBe(true);
  });

  it("a note in Trash is said to be there and is not opened", async () => {
    trash = ["n_ferry1"];
    await mount();
    const button = opens()[0];
    expect(button?.textContent).toBe("Note “Ferry refund” is in Trash");
    act(() => { button?.click(); });
    expect(said()).toBe("The note “Ferry refund” is in Trash in Notes, so it was not opened. Restore it in Notes to open it.");
  });

  it("asks nothing and shows nothing with the lab off, or when the switch reads off again", async () => {
    await mount(false);
    expect(asked()).toEqual([]);
    expect(root.querySelector(".req-stain-places")).toBeNull();
    act(() => { render(null, root); });
    lab.labsStain = false;
    await mount(true);
    expect(asked()).toEqual([]);
    expect(root.querySelector(".req-stain-places")).toBeNull();
  });

  it("shows nothing on a refusal, a failure or no places", async () => {
    placesAnswer = () => ({ status: "denied", error: { code: "forbidden", message: "no" }, invocation: "i1" });
    await mount();
    expect(root.querySelector(".req-stain-places")).toBeNull();
    act(() => { render(null, root); });
    placesAnswer = () => { throw new Error("away"); };
    await mount();
    expect(root.querySelector(".req-stain-places")).toBeNull();
    act(() => { render(null, root); });
    placesAnswer = undefined;
    spots = {};
    await mount();
    expect(root.querySelector(".req-stain-places")).toBeNull();
  });

  it("asks nothing for a request that carries only a card number, a decided request or a question", async () => {
    list = [req("req_card", {}, [{ kind: "card", value: "•••• 4242", at: "card", from: [SITE] }])];
    await mount();
    expect(asked()).toEqual([]);
    expect(asksStainPlaces({ status: "allowed", kind: "action" } as ApprovalRequest, true)).toBe(false);
    expect(asksStainPlaces({ status: "pending", kind: "question" } as ApprovalRequest, true)).toBe(false);
    expect(asksStainPlaces({ status: "pending", kind: "action" } as ApprovalRequest, false)).toBe(false);
    expect(asksStainPlaces({ status: "pending", kind: "action" } as ApprovalRequest, true)).toBe(true);
  });

  it("with its own open, an Open opens the place and says the request still waits", async () => {
    const opened: StainPlace[] = [];
    await act(async () => {
      render(h(RequestStainPlaces, { r: req("req_b"), on: true, open: (p: StainPlace) => { opened.push(p); return true; } }), root);
    });
    await flush();
    act(() => { opens()[1]?.click(); });
    expect(opened).toEqual([FILE]);
    expect(said()).toBe("Opened refund.md in Editor. This request still waits for your answer.");
  });
});

// Round one hundred and thirty-seven (round one hundred and nineteen's gap "asking again while the request stays shown"): when
// the view comes back (shown again after hidden, or the window focused again), Notes' Trash is asked again for the notes listed,
// one call, at most once every 5 seconds, and the marks follow; the keyboard stays. Since round one hundred and forty-three the
// Agent's places are asked again first (one call), and the Trash check runs on that answer.
describe("a note moved to Trash or restored while the request stays shown (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  let shift = 0;
  beforeEach(() => {
    seen = "visible";
    shift = 0;
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async (ev: "visibilitychange" | "focus") => {
    act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
    await flush();
  };

  it("shown again, it marks a note moved to Trash and then restored, keeping the keyboard and answering nothing", async () => {
    const decide = vi.spyOn(api, "decide");
    await mount();
    const file = opens()[1];
    file?.focus();
    trash = ["n_ferry1"];
    seen = "hidden";
    await back("visibilitychange");
    shift = 6_000;
    seen = "visible";
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toEqual([{ limit: 500 }, { limit: 500 }]);
    expect(asked()).toHaveLength(2);
    expect(opens().map((b) => b.textContent)).toEqual(["Note “Ferry refund” is in Trash", "Open refund.md"]);
    expect(document.activeElement).toBe(file);
    trash = [];
    shift = 9_000;
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    shift = 12_000;
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(3);
    expect(opens()[0]?.textContent).toBe("Open note “Ferry refund”");
    expect(document.activeElement).toBe(file);
    expect(decide).not.toHaveBeenCalled();
  });

  it("a hidden view, the lab off or a failed answer leaves the marks as they are", async () => {
    trash = ["n_ferry1"];
    await mount();
    trash = [];
    shift = 6_000;
    seen = "hidden";
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    seen = "visible";
    // The Agent's places asked again first (round one hundred and forty-three); a failure there asks nothing more.
    invoke.mockImplementationOnce(async () => { throw new Error("The Agent is away"); });
    await back("focus");
    expect(asked()).toHaveLength(2);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    expect(opens()[0]?.textContent).toBe("Note “Ferry refund” is in Trash");
    lab.labsStain = false;
    shift = 12_000;
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(1);
    expect(opens()[0]?.textContent).toBe("Note “Ferry refund” is in Trash");
    expect(asked()).toHaveLength(2);
  });
});

// Round one hundred and forty-three (round one hundred and thirty-seven's gap "asking the Agent's places again in Requests"):
// when the view comes back, the request asks the Agent's places again (one `agent.stain.places.v1` call, then the Trash check
// on its answer), within the same 5 seconds, so a note or file the run wrote while the request was shown is listed. A place
// already listed keeps its place, the keyboard stays and nothing is answered; with the lab off or a failed answer the rows
// stay as they are, and an answer older than one shown is dropped.
describe("a place the run wrote while the request stays shown (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  let shift = 0;
  beforeEach(() => {
    seen = "visible";
    shift = 0;
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async (ev: "visibilitychange" | "focus" = "focus") => {
    act(() => { (ev === "focus" ? window : document).dispatchEvent(new Event(ev)); });
    await flush();
  };
  const texts = () => opens().map((b) => b.textContent);
  const CLAIM: StainPlace = { app: "notes", note: "n_claim2", title: "Claim draft" };
  const SHEET: StainPlace = { app: "files", path: "money/claims.csv" };

  it("shown again, asks the Agent once more, lists the new place after the others and keeps the keyboard, answering nothing", async () => {
    const decide = vi.spyOn(api, "decide");
    await mount();
    const file = opens()[1];
    file?.focus();
    spots = { [PAGE]: [CLAIM, NOTE, FILE], "GBP 45.00": [SHEET] };
    trash = ["n_claim2"];
    seen = "hidden";
    await back("visibilitychange");
    shift = 6_000;
    seen = "visible";
    await back("visibilitychange");
    expect(asked()).toEqual([
      { values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] },
      { values: [{ value: PAGE, origin: SITE }, { value: "GBP 45.00", origin: SITE }] },
    ]);
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(root.querySelectorAll(".req-stain-places li")).toHaveLength(2);
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Note “Claim draft” is in Trash", "Open claims.csv"]);
    expect(opens()[1]).toBe(file);
    expect(document.activeElement).toBe(file);
    expect(decide).not.toHaveBeenCalled();
  });

  it("a request with no places yet lists them once the run wrote one; at most once every 5 seconds; not while hidden", async () => {
    spots = {};
    await mount();
    expect(root.querySelector(".req-stain-places")).toBeNull();
    spots = { [PAGE]: [FILE] };
    shift = 4_000;
    await back();
    expect(asked()).toHaveLength(1);
    shift = 5_000;
    seen = "hidden";
    await back();
    expect(asked()).toHaveLength(1);
    seen = "visible";
    await back();
    expect(asked()).toHaveLength(2);
    expect(texts()).toEqual(["Open refund.md"]);
    await back();
    expect(asked()).toHaveLength(2);
  });

  it("the lab off, a refusal, an odd answer or Notes away leaves the rows as they are", async () => {
    await mount();
    const shown = ["Open note “Ferry refund”", "Open refund.md"];
    spots = { [PAGE]: [CLAIM, NOTE, FILE] };
    placesAnswer = () => ({ status: "denied", error: { code: "forbidden" } });
    shift = 6_000;
    await back();
    placesAnswer = () => ({ status: "ok", output: null, invocation: "i1" });
    shift = 12_000;
    await back();
    expect(texts()).toEqual(shown);
    placesAnswer = undefined;
    const real = invoke.getMockImplementation();
    invoke.mockImplementation(async (r) => {
      if (r.action === NOTES_TRASH_ACTION) throw new Error("Notes is away");
      return (real as NonNullable<typeof real>)(r);
    });
    shift = 18_000;
    await back();
    expect(asked()).toHaveLength(4);
    expect(texts()).toEqual(shown);
    invoke.mockImplementation(real as NonNullable<typeof real>);
    lab.labsStain = false;
    shift = 24_000;
    await back();
    expect(asked()).toHaveLength(4);
    expect(texts()).toEqual(shown);
  });

  it("drops an answer older than one already shown", async () => {
    let release: (() => void) | undefined;
    const answer = (list: StainPlace[]) => ({ status: "ok", output: { places: [{ value: PAGE, origin: SITE, spots: list }] }, invocation: "i1" });
    await mount();
    placesAnswer = () => new Promise((resolve) => { release = () => resolve(answer([NOTE])); });
    shift = 6_000;
    await back();
    const earlier = release;
    placesAnswer = () => answer([CLAIM, NOTE, FILE]);
    shift = 12_000;
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Claim draft”"]);
    await act(async () => { earlier?.(); });
    await flush();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open note “Claim draft”"]);
  });

  it("where the place the keyboard was on goes, the keyboard stays in its row, or on the list", async () => {
    spots = { [PAGE]: [NOTE, FILE], "GBP 45.00": [SHEET] };
    await mount();
    opens()[1]?.focus();
    spots = { [PAGE]: [NOTE], "GBP 45.00": [SHEET] };
    shift = 6_000;
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open claims.csv"]);
    expect(document.activeElement).toBe(opens()[0]);
    opens()[1]?.focus();
    spots = { [PAGE]: [NOTE] };
    shift = 12_000;
    await back();
    expect(texts()).toEqual(["Open note “Ferry refund”"]);
    expect(document.activeElement).toBe(root.querySelector(".req-stain-places ul"));
  });
});

// Round one hundred and sixty-seven (round one hundred and sixty-four's gap): a place forgotten elsewhere while the request
// stays shown. An answer asked again that went through and gives a value none takes its places away, as a first open with none
// shows them; the box, its list and its status line stay; a failure leaves them; the keyboard stays in the row or on the list.
describe("a place forgotten elsewhere while the request stays shown (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  let shift = 0;
  beforeEach(() => {
    seen = "visible";
    shift = 0;
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async () => { act(() => { window.dispatchEvent(new Event("focus")); }); await flush(); };
  const texts = () => opens().map((b) => b.textContent);
  const SHEET: StainPlace = { app: "files", path: "money/claims.csv" };

  it("an answer with no places takes the last Opens away, the status line kept and nothing answered; a later answer lists them", async () => {
    const decide = vi.spyOn(api, "decide");
    await act(async () => { render(h(RequestStainPlaces, { r: req("req_b"), on: true, open: () => true }), root); });
    await flush();
    act(() => { opens()[0]?.click(); });
    await flush();
    const line = said();
    expect(line).toContain("still waits for your answer");
    spots = {};
    shift = 6_000;
    await back();
    expect(opens()).toHaveLength(0);
    expect(root.querySelectorAll(".req-stain-places li")).toHaveLength(0);
    expect(said()).toBe(line);
    spots = { [PAGE]: [FILE] };
    shift = 12_000;
    await back();
    expect(texts()).toEqual(["Open refund.md"]);
    expect(decide).not.toHaveBeenCalled();
  });

  it("a failure, a refusal or an odd answer leaves the last places", async () => {
    await mount();
    const shown = ["Open note “Ferry refund”", "Open refund.md"];
    const answers: (() => unknown)[] = [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { places: "none" }, invocation: "i1" }),
    ];
    for (const [i, a] of answers.entries()) {
      placesAnswer = a;
      shift = 6_000 * (i + 1);
      await back();
      expect(texts()).toEqual(shown);
    }
    expect(asked()).toHaveLength(4);
  });

  it("one of two places goes with the other kept; then the other value's last place goes", async () => {
    spots = { [PAGE]: [NOTE, FILE], "GBP 45.00": [SHEET] };
    await mount();
    expect(texts()).toEqual(["Open note “Ferry refund”", "Open refund.md", "Open claims.csv"]);
    spots = { [PAGE]: [FILE], "GBP 45.00": [SHEET] };
    shift = 6_000;
    await back();
    expect(texts()).toEqual(["Open refund.md", "Open claims.csv"]);
    spots = { [PAGE]: [FILE] };
    shift = 12_000;
    await back();
    expect(texts()).toEqual(["Open refund.md"]);
    expect(root.querySelectorAll(".req-stain-places li")).toHaveLength(1);
  });

  it("where the Open the keyboard was on goes with the last places, the keyboard goes to the list", async () => {
    await mount();
    opens()[1]?.focus();
    spots = {};
    shift = 6_000;
    await back();
    expect(opens()).toHaveLength(0);
    expect(document.activeElement).toBe(root.querySelector(".req-stain-places ul"));
  });
});

// Round one hundred and seventy-three (round one hundred and sixty-seven's gap "an empty Requests box saying in words that the
// places went"): the box an answer asked again left empty says so in one muted line where the rows were, which describes the
// list the keyboard lands on; it goes once an answer lists a place again, and shows nowhere else.
describe("an empty Requests box says the places went (Labs Stain)", () => {
  let seen: DocumentVisibilityState = "visible";
  let shift = 0;
  beforeEach(() => {
    seen = "visible";
    shift = 0;
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + shift);
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => seen });
  });
  afterEach(() => { Reflect.deleteProperty(document, "visibilityState"); });
  const back = async () => { act(() => { window.dispatchEvent(new Event("focus")); }); await flush(); };
  const gone = () => root.querySelector<HTMLElement>(".req-stain-places [data-stain-places-gone]");
  const listEl = () => root.querySelector<HTMLElement>(".req-stain-places ul");

  it("the line is plain, with no value, site, id or path in it", () => {
    expect(PLACES_GONE_LINE).toBe("The Agent no longer keeps a note or file for these values, so there is nothing to open.");
    for (const bit of [PAGE, SITE, "n_", ".md", "Stain"]) expect(PLACES_GONE_LINE).not.toContain(bit);
  });

  it("shows no line while places show; once the last go, the line is where the rows were and describes the list", async () => {
    await mount();
    expect(opens()).toHaveLength(2);
    expect(gone()).toBeNull();
    expect(listEl()?.hasAttribute("aria-describedby")).toBe(false);
    spots = {};
    shift = 6_000;
    await back();
    expect(opens()).toHaveLength(0);
    const line = gone();
    expect(line?.textContent).toBe(PLACES_GONE_LINE);
    expect(line?.classList.contains("muted")).toBe(true);
    expect(line?.id).toBeTruthy();
    expect(listEl()?.getAttribute("aria-describedby")).toBe(line?.id);
    expect(root.querySelector(".req-stain-places .cap")?.textContent).toBe("Where the Agent put these values");
    expect(root.querySelectorAll(".req-stain-places button")).toHaveLength(0);
  });

  it("the keyboard on the Open that went lands on the list, which the line describes; the status line is untouched", async () => {
    await mount();
    opens()[1]?.focus();
    const before = said();
    spots = {};
    shift = 6_000;
    await back();
    expect(document.activeElement).toBe(listEl());
    expect(listEl()?.getAttribute("aria-describedby")).toBe(gone()?.id);
    expect(said()).toBe(before);
  });

  it("goes once an answer lists a place again", async () => {
    await mount();
    spots = {};
    shift = 6_000;
    await back();
    expect(gone()).not.toBeNull();
    spots = { [PAGE]: [FILE] };
    shift = 12_000;
    await back();
    expect(opens().map((b) => b.textContent)).toEqual(["Open refund.md"]);
    expect(gone()).toBeNull();
    expect(listEl()?.hasAttribute("aria-describedby")).toBe(false);
  });

  it("a failure, a refusal or an odd answer shows no line and leaves the places", async () => {
    await mount();
    const answers: (() => unknown)[] = [
      () => { throw new Error("The Agent is away"); },
      () => ({ status: "denied", error: { code: "forbidden" } }),
      () => ({ status: "ok", output: { places: "none" }, invocation: "i1" }),
    ];
    for (const [i, a] of answers.entries()) {
      placesAnswer = a;
      shift = 6_000 * (i + 1);
      await back();
      expect(opens()).toHaveLength(2);
      expect(gone()).toBeNull();
    }
  });

  it("a request that never listed a place shows no box and no line, nor with the lab off", async () => {
    spots = {};
    await mount();
    expect(root.querySelector(".req-stain-places")).toBeNull();
    expect(gone()).toBeNull();
    act(() => { render(null, root); });
    spots = { [PAGE]: [NOTE] };
    await mount(false);
    expect(root.querySelector(".req-stain-places")).toBeNull();
    expect(root.textContent ?? "").not.toContain(PLACES_GONE_LINE);
  });
});

// Round one hundred and seventy-nine (round one hundred and seventy-six's gap "a word from the Agent when a place is
// forgotten"): a Forget that went through, in the Agent's memory sheet or in What Stain kept, asks the places again at once
// while the request stays shown, within the 5 seconds and with no focus; the rows follow and the empty box says so.
describe("a Forget heard while the request stays shown (Labs Stain)", () => {
  const word = async () => { act(() => { stainForgot(); }); await new Promise((r) => setTimeout(r, PLACES_FORGOT_MS + 10)); await flush(); };
  const gone = () => root.querySelector<HTMLElement>(".req-stain-places [data-stain-places-gone]");

  it("asks again at once; one place going keeps the other, the last going leaves the box saying so, nothing answered", async () => {
    await mount();
    expect(opens()).toHaveLength(2);
    const before = said();
    spots = { [PAGE]: [FILE] };
    await word();
    expect(asked()).toHaveLength(2);
    expect(opens().map((b) => b.textContent)).toEqual(["Open refund.md"]);
    spots = {};
    await word();
    expect(asked()).toHaveLength(3);
    expect(opens()).toHaveLength(0);
    expect(gone()?.textContent).toBe(PLACES_GONE_LINE);
    expect(said()).toBe(before);
    expect(invoke.mock.calls.every(([r]) => r.action === STAIN_PLACES_ACTION || r.action === NOTES_TRASH_ACTION)).toBe(true);
  });

  it("with the lab off asks nothing on a word", async () => {
    await mount(false);
    await word();
    expect(asked()).toEqual([]);
  });
});
