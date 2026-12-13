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
import { RequestStainPlaces, asksStainPlaces } from "../requests/RequestStainPlaces";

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
// one call, at most once every 5 seconds, and the marks follow; the Agent is not asked again and the keyboard stays.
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
    expect(asked()).toHaveLength(1);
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
    invoke.mockImplementationOnce(async () => { throw new Error("Notes is away"); });
    await back("focus");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(opens()[0]?.textContent).toBe("Note “Ferry refund” is in Trash");
    lab.labsStain = false;
    shift = 12_000;
    await back("visibilitychange");
    expect(asked(NOTES_TRASH_ACTION)).toHaveLength(2);
    expect(opens()[0]?.textContent).toBe("Note “Ferry refund” is in Trash");
    expect(asked()).toHaveLength(1);
  });
});
