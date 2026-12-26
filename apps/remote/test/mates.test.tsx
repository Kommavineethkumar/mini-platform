// @vitest-environment happy-dom
// "Your team" on the paired phone: the wire both ends share (src/mates.ts) and the card (ui/Mates.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MATES_MAX, MATES_STATUS, MATES_TEXT_MAX, hereSays, matesCommand, matesItem, parseMatesDigest, parseMatesWire, type Mate, type MatesDigest, type MatesWire } from "../src/mates";
import { normalizeSnapshot } from "../src/model";
import type { RemoteCommandResult } from "../src/protocol";
import { Kept, KeptWords } from "../src/ui/kept";
import { Mates } from "../src/ui/Mates";

const ben: Mate = { id: "m-1", name: "Ben", line: "Launch plan in Canvas", here: true }, priya: Mate = { id: "m-2", name: "Priya", line: "Back on Monday" }, cy: Mate = { id: "m-3", name: "Cy", line: "" };
const digest = (over: Partial<MatesDigest> = {}): MatesDigest => ({ v: 1, place: "p-1", where: "Design", people: [ben, priya], read: "some", last: null, ...over });

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing, and reads only that shape back", () => {
    const w: MatesWire = { mates: 1, place: "p-1", press: "write", to: "m-1", text: "Free?\nI am", cmd: "c1" };
    expect(matesCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "mates", openIfClosed: false, target: "host", params: w });
    expect(parseMatesWire({ ...w, more: 1 })).toEqual(w);
    expect(parseMatesWire({ mates: 1, place: "p-1", press: "look", cmd: "c1", text: "x" })).toEqual({ mates: 1, place: "p-1", press: "look", cmd: "c1" });
    for (const bad of [null, {}, { ...w, mates: 2 }, { ...w, place: "" }, { ...w, to: "user:u b" }, { ...w, text: " \n" }, { ...w, press: "delete" }, { ...w, cmd: 4 }]) expect(parseMatesWire(bad)).toBeNull();
    expect(parseMatesWire({ ...w, text: "x".repeat(MATES_TEXT_MAX + 9) })).toMatchObject({ text: "x".repeat(MATES_TEXT_MAX) });
  });
  it("carries an ask, and what can be asked, and drops what does not fit", () => {
    const w: MatesWire = { mates: 1, place: "p-1", press: "ask", to: "m-1", item: "i-1", cmd: "c1" };
    expect([parseMatesWire({ ...w, text: "x" }), parseMatesWire({ ...w, item: "a b" }), parseMatesWire({ ...w, to: 1 })]).toEqual([w, null, null]);
    const d = digest({ people: [{ ...ben, ask: true }], item: { id: "i-1", title: "Launch plan", shows: true }, heard: "Ben is coming." });
    expect(parseMatesDigest(d)).toEqual(d);
    expect(parseMatesDigest({ ...d, people: [{ ...ben, ask: 1 }], item: { id: "i-1", title: "" }, heard: 3 })).toEqual(digest({ people: [ben] }));
  });
  it("is taken out of the status items, so the top bar never shows it, and keeps only people", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, matesItem(digest())] } });
    expect(snap.mates).toEqual(digest());
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: MATES_STATUS, mates: { v: 2 } }] } }).mates).toBeNull();
    expect(parseMatesDigest({ ...digest(), people: [ben, { ...cy, name: "\u202e" }, { ...cy, id: "a b" }, 4], read: "x" })).toEqual(digest({ people: [ben] }));
  });
  it("says who is here in a few words", () => {
    const at = (...names: string[]) => hereSays(names.map((name) => ({ id: name, name, line: "", here: true })));
    expect([hereSays([priya]), at("Ben"), at("Ben", "Cy"), at("Ben", "Cy", "Di"), at("Ben", "Cy", "Di", "Ed")]).toEqual(["Nobody else is here now", "Ben is here", "Ben and Cy are here", "Ben, Cy and Di are here", "Ben, Cy and 2 more are here"]);
  });
});

describe("the card", () => {
  let root: HTMLElement, sent: MatesWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: MatesWire) => { sent.push(p); return answer; };
  const show = (d: MatesDigest | null, online = true) => act(async () => { render(<Mates digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes(name)) as HTMLButtonElement;
  const press = (name: string) => act(async () => { button(name).click(); });
  const type = (words: string, into = "textarea") => act(async () => { const el = root.querySelector(into) as HTMLTextAreaElement; el.value = words; el.dispatchEvent(new Event("input", { bubbles: true })); });
  const said = () => root.querySelector("[role=status]")?.textContent;
  const names = () => [...root.querySelectorAll(".mt-list strong")].map((x) => x.textContent);
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("shows nothing without a team, and is one row at rest", async () => {
    await show(null);
    expect(root.innerHTML).toBe("");
    await show(digest());
    expect([root.querySelector(".mt-here")?.textContent, root.querySelectorAll("button").length]).toEqual(["Ben is here", 1]);
  });
  it("asks for the rest once it is opened, lists them, and writes to the one pressed", async () => {
    await show(digest());
    await press("Write to someone");
    expect(sent).toEqual([{ mates: 1, place: "p-1", cmd: "c1", press: "look" }]);
    expect([names(), root.textContent?.includes("Reading who else is there")]).toEqual([["Ben", "Priya"], true]);
    await show(digest({ people: [ben, priya, cy], read: "all", last: { cmd: "c1", ok: true, say: "" } }));
    expect([names(), root.textContent?.includes("Reading who else is there")]).toEqual([["Ben", "Priya", "Cy"], false]);
    await press("Priya");
    expect(document.activeElement).toBe(root.querySelector("textarea"));
    expect(root.textContent).toContain("Back on Monday. Only Priya can read it.");
    expect(button("Send").disabled).toBe(true);
    await type(" Welcome back ");
    await press("Send");
    expect(sent[1]).toEqual({ mates: 1, place: "p-1", cmd: "c2", press: "write", to: "m-2", text: "Welcome back" });
    await show(digest({ last: { cmd: "c2", ok: true, say: "Sent to Priya." } }));
    expect([root.querySelector("textarea"), said()]).toEqual([null, "Sent to Priya."]);
  });
  it("keeps the words when it did not go, and never sends them to somebody of another team", async () => {
    await show(digest({ read: "all" }));
    await press("Write to someone");
    await show(digest({ read: "all", last: { cmd: "c1", ok: true, say: "" } }));
    await press("Ben");
    await type("Hi");
    await press("Send");
    await show(digest({ read: "all", last: { cmd: "c2", ok: false, say: "Not sent. You are offline." } }));
    expect([root.querySelector("textarea")?.value, said(), button("Send").disabled]).toEqual(["Hi", "Not sent. You are offline.", false]);
    await show(digest({ place: "p-2", where: "Sales", people: [cy], read: "all" }));
    expect([root.querySelector("textarea"), names()]).toEqual([null, ["Cy"]]);
    await press("Cy");
    expect(root.querySelector("textarea")?.value).toBe("Hi");
  });
  it("keeps the words while another tab is on show, and lets go of them once when they went meanwhile", async () => {
    const kept = new KeptWords(), team = (over: Partial<MatesDigest> = {}) => digest({ read: "all", ...over });
    const on = (d: MatesDigest) => act(async () => { render(<Kept.Provider value={kept}><Mates digest={d} online send={send} newId={() => `c${++n}`} /></Kept.Provider>, root); });
    const away = () => act(async () => { render(null, root); });
    await on(team()); await press("Write to someone");
    // The answer to the look comes while the card is away: it is no answer to what is being written.
    await press("Ben"); await type("Can you look at"); await away();
    const looked = { cmd: "c1", ok: true, say: "" };
    await on(team({ last: looked }));
    expect(root.querySelector("textarea")?.value).toBe("Can you look at");
    await type("Can you look at the plan?"); await press("Send"); await away();
    const went = { cmd: "c2", ok: true, say: "Sent to Ben." };
    await on(team({ last: went }));
    expect([root.querySelector("textarea"), said()]).toEqual([null, "Sent to Ben."]);
    await press("Write to someone"); await on(team({ last: { cmd: "c3", ok: true, say: "" } })); await press("Ben"); await type("One more"); await away();
    await on(team({ last: { cmd: "c3", ok: true, say: "" } }));
    expect(root.querySelector("textarea")?.value).toBe("One more");
  });
  it("reads the people again each time it is opened, with those it knows on screen", async () => {
    await show(digest({ people: [ben, priya, cy], read: "all" }));
    await press("Write to someone");
    expect([sent.map((s) => s.press), names(), root.textContent?.includes("Reading who else")]).toEqual([["look"], ["Ben", "Priya", "Cy"], false]);
    await show(digest({ read: "all", last: { cmd: "c1", ok: true, say: "" } }));
    expect(names()).toEqual(["Ben", "Priya"]);
    await press("Close");
    await press("Write to someone");
    expect(sent.map((s) => s.cmd)).toEqual(["c1", "c2"]);
  });
  it("does not wait for ever for an answer that never comes", async () => {
    vi.useFakeTimers();
    try {
      await show(digest({ read: "all" }));
      await press("Write to someone");
      await show(digest({ read: "all", last: { cmd: "c1", ok: true, say: "" } }));
      await press("Ben");
      await type("Hi");
      await press("Send");
      expect(button("Send").disabled).toBe(true);
      await act(async () => { vi.advanceTimersByTime(20_000); });
      expect([said(), root.querySelector("textarea")?.value, button("Send").disabled]).toEqual(["Your computer has not answered yet. Look there before you try again.", "Hi", false]);
      await show(digest({ read: "all", last: { cmd: "c2", ok: true, say: "Sent to Ben." } }));
      expect([root.querySelector("textarea"), said()]).toEqual([null, "Sent to Ben."]);
    } finally { vi.useRealTimers(); }
  });
  it("goes back a step with Escape, and says why a phone may not", async () => {
    answer = { ok: false, status: "denied", error: { code: "forbidden", message: "x" } } as RemoteCommandResult;
    await show(digest());
    await press("Write to someone");
    expect(said()).toContain("Connect it again with full access");
    await press("Ben");
    const esc = () => act(async () => { root.querySelector("section")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await esc();
    expect(names()).toEqual(["Ben", "Priya"]);
    await esc();
    expect(root.querySelector(".mt-list")).toBeNull();
  });
  it("finds a name in a long list, and says when there are more or not everyone was read", async () => {
    const many = Array.from({ length: MATES_MAX }, (_, i): Mate => ({ id: `x-${i}`, name: `Person ${i}`, line: "" }));
    await show(digest({ people: many, read: "part" }));
    await press("Write to someone");
    await show(digest({ people: many, read: "part", last: { cmd: "c1", ok: true, say: "" } }));
    expect(root.textContent).toContain(`The first ${MATES_MAX} people are listed.`);
    await type("person 41", "input");
    expect(names()).toEqual(["Person 41"]);
    await type("zoe", "input");
    expect(root.textContent).toContain("Nobody here by that name.");
    await show(digest({ read: "part", last: { cmd: "c1", ok: true, say: "" } }));
    expect(root.textContent).toContain("Not everyone could be read.");
  });
  it("asks one who is here to look at what is open on the computer", async () => {
    const item = { id: "i-1", title: "Launch plan", shows: true as const }, d = digest({ read: "all", people: [{ ...ben, ask: true }, priya], item });
    await show(d);
    await press("Write to someone");
    await show({ ...d, last: { cmd: "c1", ok: true, say: "" } });
    await press("Priya");
    expect(button("to look at it with you")).toBeUndefined();
    await press("Back");
    await press("Ben");
    expect([document.activeElement, root.querySelector("#mt-ask")?.textContent]).toEqual([button("Ask Ben to look at it with you"), "You have Launch plan open on your computer. Ben will see that."]);
    await press("Ask Ben to look at it with you");
    expect(sent[1]).toEqual({ mates: 1, place: "p-1", cmd: "c2", press: "ask", to: "m-1", item: "i-1" });
    await show(digest({ read: "all", last: { cmd: "c2", ok: true, say: "Asked Ben to look at Launch plan." }, heard: "Ben is coming." }));
    expect([root.querySelector("textarea"), said()]).toEqual([null, "Asked Ben to look at Launch plan. Ben is coming."]);
  });
  it("opens on the computer what a teammate has open, and says it once", async () => {
    const d = digest({ read: "all", people: [{ ...ben, at: { id: "i-7", title: "Launch plan" } }, priya] });
    expect([parseMatesDigest(d), parseMatesDigest({ ...d, people: [{ ...ben, at: { id: "i 7", title: "x" } }] })?.people]).toEqual([d, [ben]]);
    await show(d);
    await press("Write to someone");
    await show({ ...d, last: { cmd: "c1", ok: true, say: "" } });
    await press("Ben");
    expect(root.textContent?.match(/Launch plan/g)).toHaveLength(1);
    await press("Open it on your computer");
    expect(sent[1]).toEqual({ mates: 1, place: "p-1", cmd: "c2", press: "go", to: "m-1", item: "i-7" });
    expect(parseMatesWire(sent[1])).toEqual(sent[1]);
    await show(digest({ read: "all", last: { cmd: "c2", ok: true, say: "Launch plan is open on your computer." } }));
    expect([root.querySelector("textarea"), said()]).toEqual([null, "Launch plan is open on your computer."]);
  });
  it("has the computer follow one who is here, says so on the card, and stops", async () => {
    const all = digest({ read: "all" });
    await show(all);
    await press("Write to someone");
    await show({ ...all, last: { cmd: "c1", ok: true, say: "" } });
    await press("Priya");
    expect(button("Follow Priya on your computer")).toBeUndefined();
    await press("Back");
    await press("Ben");
    await press("Follow Ben on your computer");
    expect(sent[1]).toEqual({ mates: 1, place: "p-1", cmd: "c2", press: "follow", to: "m-1" });
    expect([parseMatesWire(sent[1]), parseMatesWire({ ...sent[1], to: "a b" })]).toEqual([sent[1], null]);
    const led = digest({ read: "all", follows: "m-1", last: { cmd: "c2", ok: true, say: "Ben is in Launch plan in Canvas." } });
    expect([parseMatesDigest(led), parseMatesDigest({ ...led, follows: "m-9" })?.follows]).toEqual([led, undefined]);
    await show(led);
    expect(root.querySelector("#mt-led")?.textContent).toBe("Your computer follows Ben.");
    await press("Stop following");
    expect(sent[2]).toEqual({ mates: 1, place: "p-1", cmd: "c3", press: "stop" });
    expect(parseMatesWire(sent[2])).toEqual(sent[2]);
    await show({ ...led, follows: undefined, last: { cmd: "c3", ok: true, say: "Your computer no longer follows Ben." } });
    expect([root.querySelector("#mt-led"), said()]).toEqual([null, "Your computer no longer follows Ben."]);
  });
  it("cannot be opened while the computer is away", async () => {
    await show(digest(), false);
    expect([button("Write to someone").disabled, said()]).toEqual([true, "Waiting for your computer."]);
  });
});
