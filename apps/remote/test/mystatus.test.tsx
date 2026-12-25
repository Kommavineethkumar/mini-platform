// @vitest-environment happy-dom
// "Your status" on the paired phone: the wire both ends share (src/mystatus.ts) and the card (ui/MyStatus.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { normalizeSnapshot } from "../src/model";
import { MYSTATUS_STATUS, parseStatusDigest, parseStatusWire, statusCommand, statusItem, type StatusDigest, type StatusWire } from "../src/mystatus";
import type { RemoteCommandResult } from "../src/protocol";
import { MyStatus } from "../src/ui/MyStatus";

const digest = (over: Partial<StatusDigest> = {}): StatusDigest => ({
  v: 1, place: "p-1", words: null, ready: [{ text: "In a meeting", ends: "for an hour" }, { text: "Out today", ends: "until tomorrow" }],
  who: "Everyone in Design sees this, also while you are away.", last: null, ...over,
});
const base = { mystatus: 1, place: "p-1", cmd: "c1" } as const;

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing, and reads only that shape back", () => {
    const w: StatusWire = { ...base, press: "say", text: "At lunch", until: "hour" };
    expect(statusCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "mystatus", openIfClosed: false, target: "host", params: w });
    expect(parseStatusWire({ ...w, scope: "another team" })).toEqual(w);
    expect(parseStatusWire({ ...base, press: "clear", text: "x" })).toEqual({ ...base, press: "clear" });
    expect(parseStatusWire({ ...w, text: "x".repeat(400) })).toMatchObject({ text: expect.stringMatching(/^.{1,60}$/) });
    for (const bad of [null, {}, { ...w, mystatus: 2 }, { ...w, place: "a b" }, { ...w, cmd: "" }, { ...w, text: " " }, { ...w, until: "year" }, { ...base, press: "read" }]) expect(parseStatusWire(bad)).toBeNull();
  });
  it("is taken out of the status items, so the top bar never shows it", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, statusItem(digest({ words: "Out today" }))] } });
    expect(snap.mystatus).toEqual(digest({ words: "Out today" }));
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: MYSTATUS_STATUS, mystatus: { v: 2 } }] } }).mystatus).toBeNull();
    expect(parseStatusDigest({ ...digest(), ready: [4, { text: "" }, { text: "Out today", ends: "until tomorrow" }] })?.ready).toEqual([{ text: "Out today", ends: "until tomorrow" }]);
  });
});

describe("the card", () => {
  let root: HTMLElement, sent: StatusWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: StatusWire) => { sent.push(p); return answer; };
  const show = (d: StatusDigest | null, online = true) => act(async () => { render(<MyStatus digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
  const press = (name: string) => act(async () => { button(name).click(); });
  const type = (text: string) => act(async () => { const i = root.querySelector("input") as HTMLInputElement; i.value = text; i.dispatchEvent(new InputEvent("input", { bubbles: true })); });
  const said = () => root.querySelector("[role=status]")?.textContent;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("shows nothing where there is no team to tell, and one button where nothing is said", async () => {
    await show(null);
    expect(root.innerHTML).toBe("");
    await show(digest());
    expect([...root.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Say how you are"]);
  });
  it("says a ready one with one press, tells who sees it, and closes once the computer said it", async () => {
    await show(digest());
    await press("Say how you are");
    expect(root.textContent).toContain("Everyone in Design sees this");
    expect(document.activeElement).toBe(button("In a meeting, for an hour"));
    await press("In a meeting, for an hour");
    expect(sent).toEqual([{ ...base, press: "ready", text: "In a meeting" }]);
    expect(button("Out today, until tomorrow").disabled).toBe(true);
    await show(digest({ words: "In a meeting, until 15:00", last: { cmd: "c1", ok: true, say: "Your team sees it." } }));
    expect([root.querySelector("form"), root.querySelector("strong")?.textContent, said()]).toEqual([null, "In a meeting, until 15:00", "Your team sees it."]);
  });
  it("sends the person's own words with how long they show", async () => {
    await show(digest());
    await press("Say how you are");
    expect(button("Save status").disabled).toBe(true);
    await type("  At the dentist ");
    expect(button("In a meeting, for an hour")).toBeUndefined();
    await act(async () => { const s = root.querySelector("select") as HTMLSelectElement; s.value = "tomorrow"; s.dispatchEvent(new Event("change", { bubbles: true })); });
    await act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(sent).toEqual([{ ...base, press: "say", text: "At the dentist", until: "tomorrow" }]);
  });
  it("keeps the words when it did not go through, and says why", async () => {
    await show(digest());
    await press("Say how you are");
    await type("At lunch");
    await act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await show(digest({ last: { cmd: "c1", ok: false, say: "Not saved. Mini cannot reach your team right now." } }));
    expect([root.querySelector("input")?.value, said(), button("Save status").disabled]).toEqual(["At lunch", "Not saved. Mini cannot reach your team right now.", false]);
  });
  it("clears what was said, and says why when this phone may only read", async () => {
    answer = { ok: false, status: "denied", error: { code: "forbidden", message: "This command is outside your paired access scope." } } as RemoteCommandResult;
    await show(digest({ words: "Out today" }));
    await press("Clear your status");
    expect(sent).toEqual([{ ...base, press: "clear" }]);
    expect([button("Clear your status").disabled, said()]).toEqual([false, "This phone may not do that. Connect it again with full access to set your status from it."]);
  });
  it("cannot be pressed while the computer is away", async () => {
    await show(digest({ words: "Out today" }), false);
    expect([...root.querySelectorAll("button")].every((b) => b.disabled)).toBe(true);
    expect(said()).toBe("Waiting for your computer.");
  });
});
