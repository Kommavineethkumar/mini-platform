// @vitest-environment happy-dom
// "Check-in" on the paired phone: the wire both ends share (src/checkinpad.ts) and the card (ui/CheckinCard.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CHECKIN_STATUS, CHECKIN_TEXT_MAX, checkinCommand, checkinItem, parseCheckinDigest, parseCheckinWire, type CheckinDigest, type CheckinDraft, type CheckinWire } from "../src/checkinpad";
import { normalizeSnapshot } from "../src/model";
import type { RemoteCommandResult } from "../src/protocol";
import { CheckinCard } from "../src/ui/CheckinCard";

const draft: CheckinDraft = { done: "- Welcome page", next: "- Tour", blockers: "", health: "at_risk", from: "Since your last check-in: 1 finished" };
const digest = (over: Partial<CheckinDigest> = {}): CheckinDigest => ({ v: 1, place: "p-1", where: "Launch", draft: null, last: null, ...over });

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing, and reads only that shape back", () => {
    const w: CheckinWire = { checkin: 1, place: "p-1", cmd: "c1", press: "post", done: "- A\n- B", next: "", blockers: "", health: "on_track" };
    expect(checkinCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "checkin", openIfClosed: false, target: "host", params: w });
    expect(parseCheckinWire({ ...w, more: 1 })).toEqual(w);
    expect(parseCheckinWire({ checkin: 1, place: "p-1", cmd: "c1", press: "draft", done: "x" })).toEqual({ checkin: 1, place: "p-1", cmd: "c1", press: "draft" });
    for (const bad of [null, {}, { ...w, checkin: 2 }, { ...w, place: "" }, { ...w, cmd: 4 }, { ...w, health: "great" }, { ...w, done: " \n" }, { ...w, press: "delete" }]) expect(parseCheckinWire(bad)).toBeNull();
    expect(parseCheckinWire({ ...w, done: "x".repeat(CHECKIN_TEXT_MAX + 9) })).toMatchObject({ done: "x".repeat(CHECKIN_TEXT_MAX) });
  });
  it("is taken out of the status items, so the top bar never shows it", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, checkinItem(digest({ draft }))] } });
    expect(snap.checkin).toEqual(digest({ draft }));
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: CHECKIN_STATUS, checkin: { v: 2 } }] } }).checkin).toBeNull();
    expect(parseCheckinDigest({ ...digest(), draft: { done: 4, health: "great" } })?.draft).toEqual({ done: "", next: "", blockers: "", health: "on_track", from: "" });
  });
});

describe("the card", () => {
  let root: HTMLElement, sent: CheckinWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: CheckinWire) => { sent.push(p); return answer; };
  const show = (d: CheckinDigest | null, online = true) => act(async () => { render(<CheckinCard digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
  const press = (name: string) => act(async () => { button(name).click(); });
  const boxes = () => [...root.querySelectorAll("textarea")];
  const type = (i: number, words: string) => act(async () => { const el = boxes()[i]; el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const chosen = () => root.querySelector('[aria-checked="true"]')?.textContent;
  const said = () => root.querySelector("[role=status]")?.textContent;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("shows nothing without a project, and is one row at rest", async () => {
    await show(null);
    expect(root.textContent).toBe("");
    await show(digest());
    expect([root.querySelector("h2")?.textContent, boxes().length, sent.length]).toEqual(["Check-in", 0, 0]);
    expect(root.textContent).toContain("Launch");
  });
  it("asks for a draft when it is opened, and fills only what the person has not written", async () => {
    await show(digest()); await press("Write one");
    expect(sent).toEqual([{ checkin: 1, place: "p-1", cmd: "c1", press: "draft" }]);
    expect(document.activeElement).toBe(boxes()[0]);
    expect(root.textContent).toContain("Reading your tasks");
    await type(1, "Rest");
    await show(digest({ draft, last: { cmd: "c1", ok: true, say: "" } }));
    expect(boxes().map((b) => b.value)).toEqual(["- Welcome page", "Rest", ""]);
    expect([chosen(), root.textContent?.includes(draft.from)]).toEqual(["At risk", true]);
  });
  it("posts what it shows, closes once that went through, and forgets the words", async () => {
    await show(digest({ draft })); await press("Write one");
    expect(sent).toEqual([]);
    await type(2, "Waiting for the logo"); await press("On track"); await press("Post");
    expect(sent).toEqual([{ checkin: 1, place: "p-1", cmd: "c1", press: "post", done: "- Welcome page", next: "- Tour", blockers: "Waiting for the logo", health: "on_track" }]);
    expect(button("Post").disabled).toBe(true);
    await show(digest({ last: { cmd: "c1", ok: true, say: "Posted to Launch." } }));
    expect([boxes().length, said()]).toEqual([0, "Posted to Launch."]);
    await press("Write one");
    expect(boxes().map((b) => b.value)).toEqual(["", "", ""]);
  });
  it("keeps the words after a post that failed, and says why", async () => {
    await show(digest({ draft })); await press("Write one"); await type(0, "All of it"); await press("Post");
    await show(digest({ draft, last: { cmd: "c1", ok: false, say: "Not posted. Offline." } }));
    expect([boxes()[0].value, said(), button("Post").disabled]).toEqual(["All of it", "Not posted. Offline.", false]);
    answer = { ok: false, error: { code: "forbidden", message: "no" } } as RemoteCommandResult;
    await press("Post");
    expect(said()).toContain("Connect it again with full access");
  });
  it("never carries what was written for one project over to another", async () => {
    await show(digest()); await press("Write one"); await type(0, "For Launch");
    await show(digest({ place: "p-2", where: "Sales" }));
    expect([boxes().length, root.textContent?.includes("For Launch")]).toEqual([0, false]);
    await press("Write one");
    expect(boxes()[0].value).toBe("");
    await show(digest());
    await press("Go on writing");
    expect(boxes()[0].value).toBe("For Launch");
  });
  it("posts nothing empty or while the computer is away, and closes with Escape", async () => {
    await show(digest({ draft: { ...draft, done: "", next: "" } })); await press("Write one");
    expect(button("Post").disabled).toBe(true);
    await type(0, "x"); expect(button("Post").disabled).toBe(false);
    await show(digest({ draft }), false);
    expect([button("Post").disabled, said()]).toEqual([true, "Waiting for your computer."]);
    await act(async () => { boxes()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(boxes().length).toBe(0);
  });
});
