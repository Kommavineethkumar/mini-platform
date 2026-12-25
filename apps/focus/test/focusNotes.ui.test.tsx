// @vitest-environment happy-dom
// Leave a note, one page at a time: writing one, whom it is for, what waits, and when the ones to the person show.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { NOTES_ALL, NOTES_EACH } from "../src/focusNotes";
import { host } from "./labHost";
import { team } from "./teamRoom";

vi.mock("@mini/sdk", async () => {
  const { host } = await import("./labHost"), { team } = await import("./teamRoom");
  return { mini: Object.assign(host.mini, { collab: team.collab }) };
});
const { App } = await import("../src/App");

const WS = "acc/ws", KEY = "w:acc/org/ws", MIN = 60_000, NOW = new Date(2026, 5, 3, 14, 0, 20).getTime();
let root: HTMLDivElement;
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async (into = root) => { await act(async () => { render(<App />, into); }); await flush(); };
const buttons = (at: Element = root) => [...at.querySelectorAll<HTMLButtonElement>("button")];
const press = async (b: HTMLButtonElement | null | undefined) => { if (!b) throw new Error("No such button"); await act(async () => { b.focus(); b.click(); }); await flush(); };
const named = (text: string, at: Element = root) => buttons(at).find((b) => b.textContent?.trim().startsWith(text));
const labelled = (label: string) => buttons().find((b) => b.getAttribute("aria-label") === label);
const someone = (id: string, name: string, minutes: number) => act(async () => { team.put(id, { name, until: NOW + minutes * MIN, from: "pc" }); });
const box = () => root.querySelector<HTMLElement>(".note-box");
const field = () => root.querySelector<HTMLInputElement>(".note-field input");
const write = (text: string) => act(async () => { const i = field(); if (!i) throw new Error("No box"); i.value = text; i.dispatchEvent(new Event("input", { bubbles: true })); });
const key = async (k: string, at: Element | null = field()) => { await act(async () => { at?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); await flush(); };
const notes = () => team.entries(KEY, "focus-notes");
const leftHere = () => [...root.querySelectorAll(".notes-left li")].map((l) => [...l.querySelectorAll("p")].map((p) => p.textContent).join(" "));
const mine = () => root.querySelector<HTMLElement>(".notes-for-me");
const texts = () => [...root.querySelectorAll(".notes-for-me .note-text")].map((p) => p.textContent);
const said = () => [...root.querySelectorAll("[role=status]")].map((p) => p.textContent).filter(Boolean).join(" | ");

beforeEach(() => {
  host.reset(); team.reset();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
  host.state.context = { workspace: WS, account: "acc", org: "org" };
  team.state.scope = team.team();
  root = document.createElement("div"); document.body.append(root);
  document.hasFocus = () => true;
});
afterEach(() => { act(() => { render(null, root); }); document.body.replaceChildren(); vi.useRealTimers(); });

it("a note is written in place, says who could read it, and waits where its writer can take it back", async () => {
  await mount();
  await someone("a", "Asha", 30);
  const open = labelled("Leave a note for Asha");
  await press(open);
  expect(document.activeElement).toBe(field());
  expect(field()?.getAttribute("aria-label")).toBe("Your note for Asha");
  expect(document.getElementById(field()?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Asha gets it when the block ends. It is not private: others in Studio could read it too, so keep it short and light.");
  expect(field()?.maxLength).toBe(280);
  await write("  Tea at four? ");
  await key("Enter");
  expect(notes()).toEqual([{ id: expect.stringMatching(/^me1:[a-z0-9]+$/), by: "me1", to: "a", toName: "Asha", name: "Ben", text: "Tea at four?" }]);
  expect(box()).toBeNull();
  expect(document.activeElement).toBe(labelled("Leave a note for Asha"));
  expect(leftHere()).toEqual(["“Tea at four?” Asha gets it when the block ends."]);
  expect(said()).toBe("Your note for Asha is left.");
  // Nothing went into the room that says who is in focus.
  expect(team.entries().map((e) => e.id)).toEqual(["a"]);
  await press(labelled("Take back your note for Asha"));
  expect(notes()).toEqual([]);
  expect(root.querySelector(".notes-left")).toBeNull();
  expect(document.activeElement).not.toBe(document.body);
  expect(said()).toBe("Your note for Asha is taken back.");
});

it("a note written without a connection is said to wait for one, not to be left", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await press(labelled("Leave a note for Asha"));
  await write("Tea at four?");
  await act(async () => { team.setStatus("offline"); });
  await key("Enter");
  expect(said()).toContain("Your note for Asha goes out when Mini can reach Studio again.");
  expect(said()).not.toContain("is left");
});

it("Escape and Cancel close the box, an empty one is not sent, and one press sends one note", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await press(named("Leave a note"));
  await key("Enter");
  expect(notes()).toEqual([]);
  expect(document.activeElement).toBe(field());
  await write("Hello");
  await key("Escape");
  expect(box()).toBeNull();
  expect(document.activeElement).toBe(named("Leave a note"));
  await press(named("Leave a note"));
  expect(field()?.value).toBe("");
  await write("Hello");
  let go = () => {};
  team.state.gate = new Promise((r) => { go = r; });
  await key("Enter");
  expect(box()).toBeNull();
  go();
  await flush();
  expect(notes()).toHaveLength(1);
});

it("a line with several people asks who it is for before anything is sent", async () => {
  await mount();
  await someone("a", "Asha", 30); await someone("b", "Bo", 30); await someone("c", "Cara", 50);
  await press(labelled("Leave a note for one of Asha and Bo"));
  const pick = () => root.querySelector<HTMLSelectElement>(".note-for select");
  expect(document.activeElement).toBe(pick());
  expect([...(pick()?.options ?? [])].map((o) => o.textContent)).toEqual(["Choose who", "Asha", "Bo"]);
  await write("Lunch?");
  await press(named("Leave note"));
  expect(notes()).toEqual([]);
  expect(root.querySelector(".note-problem")?.textContent).toBe("Choose who it is for.");
  expect(document.activeElement).toBe(pick());
  await act(async () => { const p = pick(); if (p) { p.value = "b"; p.dispatchEvent(new Event("change", { bubbles: true })); } });
  expect(root.querySelector(".note-problem")).toBeNull();
  await press(named("Leave note"));
  expect(notes()).toMatchObject([{ to: "b", toName: "Bo", text: "Lunch?" }]);
  expect(leftHere()).toEqual(["“Lunch?” Bo gets it when the block ends."]);
});

it("keeps the words when the block ends while they are written, and does not send them as a note for later", async () => {
  await mount();
  await someone("a", "Asha", 30); await someone("c", "Cara", 50);
  await press(labelled("Leave a note for Asha"));
  await write("Can you look at");
  // Asha gives the block more time: the box goes along with the line, and keeps the words.
  await someone("a", "Asha", 70);
  expect(field()?.value).toBe("Can you look at");
  expect(box()?.closest("li")?.previousElementSibling?.textContent).toContain("Asha");
  await act(async () => { team.drop("a"); });
  expect(box()?.textContent).toContain("Asha is not in focus any more, so you can say it now.");
  expect(field()?.value).toBe("Can you look at");
  expect(named("Leave note")).toBeUndefined();
  await key("Enter");
  expect(notes()).toEqual([]);
  await press(named("Close"));
  expect(box()).toBeNull();
});

it("a half-written note is put aside while a block of the person's own runs, and is there after it", async () => {
  await mount();
  await someone("a", "Asha", 60);
  await press(named("Leave a note"));
  await write("Can you look at");
  await press(named("Start"));
  expect(box()).toBeNull();
  await press(named("Cancel"));
  expect(field()?.value).toBe("Can you look at");
});

it("a note that could not be left comes back with its words, and one that could not be taken back stays", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await press(named("Leave a note"));
  await write("Tea?");
  team.state.refuse = new Error("down");
  await key("Enter");
  expect(field()?.value).toBe("Tea?");
  expect(root.querySelector(".note-problem")?.textContent).toBe("Your note was not left. Try again.");
  team.state.refuse = undefined;
  await key("Enter");
  expect(notes()).toHaveLength(1);
  team.state.refuse = new Error("down");
  await press(named("Take it back"));
  expect(root.querySelector(".in-focus [role=alert]")?.textContent).toBe("Your note for Asha could not be taken back. Try again.");
  expect(leftHere()).toHaveLength(1);
});

it("says so when the person, or the place, has enough waiting", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await act(async () => { for (let i = 0; i < NOTES_EACH; i++) team.note("me1", "a", `n${i}`, { toName: "Asha" }); });
  await press(named("Leave a note"));
  expect(field()).toBeNull();
  expect(box()?.textContent).toContain("10 of your notes are waiting, the most you can leave here.");
  await press(named("Close"));
  await press(named("Take it back"));
  await act(async () => { for (let i = 0; i < NOTES_ALL; i++) team.note(`u${i}`, "z", "x"); });
  await press(named("Leave a note"));
  expect(box()?.textContent).toContain("Too many notes are waiting in Studio.");
});

it("nothing tells the person of a note while their block runs or is paused; it shows when the block ends", async () => {
  await mount();
  await press(named("Start"));
  const before = root.innerHTML;
  await act(async () => { team.note("a", "me1", "Tea at four?", { name: "Asha" }); });
  await flush();
  expect(root.innerHTML).toBe(before);
  await press(named("Pause"));
  expect(root.textContent).not.toContain("Tea");
  expect(root.innerHTML).not.toMatch(/While you were in focus/);
  await press(named("Resume"));
  await press(named("Finish early"));
  expect(mine()?.querySelector("h2")?.textContent).toBe("While you were in focus");
  expect(mine()?.querySelector("li")?.textContent).toMatch(/^Asha Today .*Tea at four\?Do it nextKeep for later$/);
  expect(said()).toContain("1 note came while you were in focus.");
  // Another block before it is cleared: it waits again.
  await press(named("Start"));
  expect(mine()).toBeNull();
  expect(said()).toBe("");
  await press(named("Cancel"));
  expect(texts()).toEqual(["Tea at four?"]);
  await press(named("Done"));
  // What was said is gone from the room; only that it was read is left, for whoever wrote it.
  expect(notes()).toEqual([expect.objectContaining({ id: expect.stringMatching(/^read:a:/), by: "me1", read: "a", name: "Ben" })]);
  expect(JSON.stringify(notes())).not.toContain("Tea");
  expect(mine()).toBeNull();
  expect(document.activeElement).toBe(root.querySelector(".cta"));
});

it("shows what waited when Focus is opened again, with sharing off, and only what is for this person", async () => {
  team.note("a", "me1", "For you", { name: "Asha" });
  team.note("a", "b", "For Bo", { name: "Asha", toName: "Bo" });
  team.note("c", "me1", "Written over", { id: "a:77", name: "Asha" });
  await mount();
  expect(texts()).toEqual(["For you"]);
  expect(root.textContent).not.toContain("For Bo");
  expect(root.textContent).not.toContain("Written over");
  expect(root.querySelector(".notes-left")).toBeNull();
});

it("a block that runs on another computer of the person's holds notes back until it is over", async () => {
  team.put("me1", { name: "Ben", until: NOW + 10 * MIN, from: "laptop" });
  team.note("a", "me1", "Tea?", { name: "Asha" });
  await mount();
  expect(mine()).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(10 * MIN + 100); });
  await flush();
  expect(texts()).toEqual(["Tea?"]);
});

it("Done clears what is on the screen, and what is not stays; one that fails is said", async () => {
  for (let i = 0; i < 7; i++) team.note(`u${i}`, "me1", `n${i}`, { name: `Person ${i}`, at: NOW - (10 - i) * MIN });
  await mount();
  expect(texts()).toEqual(["n0", "n1", "n2", "n3", "n4"]);
  team.state.refuse = new Error("down");
  await press(named("Done"));
  expect(mine()?.querySelector("[role=alert]")?.textContent).toBe("The notes could not be cleared. Try again.");
  expect(texts()).toHaveLength(5);
  team.state.refuse = undefined;
  await press(named("Done"));
  expect(texts()).toEqual(["n5", "n6"]);
  expect(document.activeElement).toBe(named("Done"));
});

it("a note that is gone without a word leaves its writer's list, and nothing is claimed about it", async () => {
  await mount();
  await someone("a", "Asha", 30);
  await act(async () => { team.note("me1", "a", "Tea?", { id: "me1:1", toName: "Asha" }); });
  await act(async () => { team.drop("a"); });
  expect(leftHere()).toEqual(["“Tea?” Asha sees it once the block is over and Focus is open."]);
  await act(async () => { team.drop("me1:1", KEY, "focus-notes"); });
  expect(leftHere()).toEqual([]);
  expect(root.textContent).not.toMatch(/read by|seen/i);
});

it("old notes of the person's own and to them are taken away, never those between others, and once only when refused", async () => {
  const at = NOW - 8 * 86_400_000;
  team.note("me1", "a", "mine", { id: "me1:1", at }); team.note("a", "me1", "to me", { id: "a:1", at }); team.note("a", "b", "theirs", { id: "a:2", at });
  await mount();
  expect(notes().map((n) => n.id)).toEqual(["a:2"]);
  expect(mine()).toBeNull();
  expect(team.state.writes).toHaveLength(2);
});

it("someone who may only look is offered no note, and is told why theirs cannot be cleared", async () => {
  team.state.scope = team.team({ role: "viewer" });
  team.note("a", "me1", "Tea?", { name: "Asha" });
  await mount();
  await someone("a", "Asha", 30);
  expect(named("Leave a note")).toBeUndefined();
  expect(texts()).toEqual(["Tea?"]);
  expect(named("Done")).toBeUndefined();
  expect(mine()?.textContent).toContain("You can only look in Studio, so these cannot be cleared from here.");
  expect(team.state.writes).toEqual([]);
});

it("two windows of one person: cleared in one, gone in the other", async () => {
  const other = document.createElement("div"); document.body.append(other);
  team.note("a", "me1", "Tea?", { name: "Asha" });
  await mount(); await mount(other);
  expect(other.querySelector(".notes-for-me")).not.toBeNull();
  await press(named("Done"));
  expect(other.querySelector(".notes-for-me")).toBeNull();
  act(() => { render(null, other); });
});

it("a draft does not follow the person into another project, and notes stay in the place they were left", async () => {
  team.state.scope = team.team({ project: "Launch" });
  await mount();
  await act(async () => { team.put("a", { name: "Asha", until: NOW + 30 * MIN, from: "pc" }, "a", `${"j:acc/org/ws/"}Launch`); });
  await press(named("Leave a note"));
  await write("About Launch");
  await act(async () => { team.say(team.team({ project: "Hiring" })); });
  await flush();
  expect(box()).toBeNull();
  expect(root.textContent).not.toContain("About Launch");
});

it("a personal workspace opens no room and shows no trace of notes", async () => {
  host.state.context = { workspace: "local:one" };
  team.state.scope = { ...team.team(), kind: "personal", key: "p:local:one", workspaceId: "local:one", role: "owner", capabilities: { canRead: true, canWrite: true, canArrange: true, isPersonal: true } };
  await mount();
  expect(team.state.opened).toBe(0);
  expect(root.querySelector("[class*=note], .in-focus")).toBeNull();
});

it("long words and right-to-left names stay in their own bounds", async () => {
  await mount();
  await someone("a", "نور".repeat(40), 30);
  await press(named("Leave a note"));
  await write("x".repeat(270));
  expect(box()?.querySelector(".note-spare")?.textContent).toBe("10 left");
  await key("Enter");
  expect(root.querySelector(".notes-left .note-text bdi")?.textContent).toHaveLength(270);
  expect(root.querySelector(".notes-left p:not(.note-text) bdi")?.textContent).toBe("نور".repeat(40));
});

const change = () => root.querySelector<HTMLElement>("fieldset[aria-label^='Change your note']");
const readLine = () => root.querySelector(".notes-read")?.textContent;
const kept = () => root.querySelector<HTMLElement>(".parked");
const last = (text: string) => buttons().filter((b) => b.textContent?.trim() === text).at(-1);

it("a waiting note is changed in place, by its writer alone, and stays one note", async () => {
  team.note("me1", "a", "Tea at four?", { id: "me1:1", toName: "Asha" });
  await mount();
  await press(labelled("Change your note for Asha"));
  expect(document.activeElement).toBe(field());
  expect(field()?.value).toBe("Tea at four?");
  await write("  Tea at five? ");
  await key("Enter");
  expect(change()).toBeNull();
  expect(notes()).toEqual([{ id: "me1:1", by: "me1", to: "a", toName: "Asha", name: "", text: "Tea at five?" }]);
  expect(leftHere()).toEqual(["“Tea at five?” Asha sees it once the block is over and Focus is open."]);
  expect(said()).toBe("Your note for Asha is changed.");
  expect(document.activeElement).toBe(labelled("Change your note for Asha"));
  // Escape leaves it as it was, and nothing at all is no note.
  await press(named("Change"));
  await write("");
  await key("Enter");
  expect(change()).not.toBeNull();
  await key("Escape");
  expect(change()).toBeNull();
  expect(notes()).toMatchObject([{ text: "Tea at five?" }]);
});

it("a note that is read while it is being changed is not brought back, and the words stay in the field", async () => {
  team.note("me1", "a", "Tea?", { id: "me1:1", toName: "Asha" });
  await mount();
  await press(named("Change"));
  await write("Tea at five?");
  await act(async () => { team.drop("me1:1", KEY, "focus-notes"); team.read("a", "me1", "me1:1", "Asha"); });
  await flush();
  expect(change()?.textContent).toContain("Asha has read this note, so it cannot be changed any more.");
  expect(field()?.value).toBe("Tea at five?");
  expect(buttons(change() ?? root).map((b) => b.textContent)).toEqual(["Close"]);
  await key("Enter");
  expect(notes().map((n) => n.id)).toEqual(["read:me1:1"]);
  await press(named("Close"));
  expect(change()).toBeNull();
  expect(readLine()).toBe("Asha has read your note. OK");
});

it("a change that meets the note being cleared loses, whoever's press reaches the Portal last", async () => {
  team.note("me1", "a", "Tea?", { id: "me1:1", toName: "Asha" });
  await mount();
  await press(named("Change"));
  await write("Tea at five?");
  let go = () => {};
  team.state.gate = new Promise((r) => { go = r; });
  await key("Enter");
  await act(async () => { team.drop("me1:1", KEY, "focus-notes"); team.read("a", "me1", "me1:1", "Asha"); });
  go();
  await flush();
  expect(notes().map((n) => n.id)).toEqual(["read:me1:1"]);
  expect(change()?.textContent).toContain("Asha has read this note");
});

it("a change that cannot be saved keeps its words and says why", async () => {
  team.note("me1", "a", "Tea?", { id: "me1:1", toName: "Asha" });
  await mount();
  await press(named("Change"));
  await write("Tea at five?");
  team.state.refuse = new Error("down");
  await key("Enter");
  expect(change()?.querySelector("[role=alert]")?.textContent).toBe("Your change was not saved. Try again.");
  expect(field()?.value).toBe("Tea at five?");
  team.state.refuse = undefined;
  await act(async () => { team.setStatus("offline"); });
  await key("Enter");
  expect(change()?.querySelector("[role=alert]")?.textContent).toBe("Mini cannot reach Studio right now, so your note is as it was. Try again later.");
  expect(notes()).toMatchObject([{ text: "Tea?" }]);
  // A block of one's own puts it aside, and it is there after it.
  await press(named("Start"));
  expect(change()).toBeNull();
  await press(named("Cancel"));
  expect(field()?.value).toBe("Tea at five?");
});

it("whoever wrote a note reads that it was read, once, quietly and not during a block, until they press OK", async () => {
  await mount();
  await press(named("Start"));
  const before = root.innerHTML;
  await act(async () => { team.read("a", "me1", "me1:1", "Asha"); team.read("a", "me1", "me1:2", "Asha"); });
  await flush();
  expect(root.innerHTML).toBe(before);
  await press(named("Cancel"));
  expect(readLine()).toBe("Asha has read your notes. OK");
  expect(said()).not.toContain("read");
  await act(async () => { team.read("b", "me1", "me1:3", "Bo"); });
  expect(readLine()).toBe("Asha and Bo have read your notes. OK");
  await press(labelled("OK, clear this message"));
  expect(readLine()).toBeUndefined();
  expect(notes()).toEqual([]);
  expect(document.activeElement).not.toBe(document.body);
});

it("believes nobody else about it: not somebody a note was not for, the person's own hand, or one that is still there", async () => {
  team.note("me1", "a", "Tea?", { id: "me1:1", toName: "Asha" });
  team.read("a", "me1", "me1:1", "Asha"); // Changed just before it was cleared: it still waits.
  team.read("a", "b", "b:1", "Asha");
  team.read("me1", "me1", "me1:4", "Ben");
  team.read("a", "me1", "b:7", "Asha");
  await mount();
  expect(readLine()).toBeUndefined();
  expect(leftHere()).toHaveLength(1);
});

it("one of several notes is cleared by itself, and the keyboard goes to the next", async () => {
  for (const [i, who] of ["Asha", "Bo", "Cara"].entries()) team.note(`u${i}`, "me1", `n${i}`, { name: who, at: NOW - (10 - i) * MIN });
  await mount();
  expect(mine()?.textContent).toContain("Whoever wrote a note can see that you have read it once it leaves this list.");
  await press(labelled("Clear the note from Bo"));
  expect(texts()).toEqual(["n0", "n2"]);
  expect(document.activeElement).toBe(labelled("Clear the note from Cara"));
  expect(said()).toContain("The note from Bo is cleared.");
  expect(notes().filter((n) => "read" in n)).toEqual([expect.objectContaining({ by: "me1", read: "u1" })]);
  await press(labelled("Clear the note from Cara"));
  // The last one has only Done to clear it.
  expect(labelled("Clear the note from Asha")).toBeUndefined();
  expect(document.activeElement).toBe(labelled("Do it next, the note from Asha"));
});

it("words that change just before they are cleared are not taken for read, and what was answered to them stays", async () => {
  team.note("a", "me1", "Tea at four?", { id: "a:1", name: "Asha", now: true });
  team.answer("me1", "a", "a:1", "after", "Ben");
  await mount();
  let go = () => {};
  team.state.gate = new Promise((r) => { go = r; });
  await press(named("Done"));
  await act(async () => { team.note("a", "me1", "Tea at five?", { id: "a:1", name: "Asha", now: true }); });
  team.state.gate = undefined;
  go();
  await flush();
  expect(texts()).toEqual(["Tea at five?"]);
  expect(mine()?.querySelector("[role=alert]")?.textContent).toBe("Asha changed this note just now. Read it again before you clear it.");
  expect(notes().map((n) => n.id).sort()).toEqual(["a:1", "now:a:1"]);
  await press(named("Done"));
  expect(notes().map((n) => n.id)).toEqual(["read:a:1"]);
});

it("Do it next makes it the intention, starts nothing, and the note is there again after the block", async () => {
  team.note("a", "me1", "Look at the budget", { name: "Asha" });
  await mount();
  await press(labelled("Do it next, the note from Asha"));
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  const input = root.querySelector<HTMLInputElement>(".setup .intention input");
  expect(input?.value).toBe("Look at the budget");
  expect(document.activeElement).toBe(input);
  expect(host.store().get("focus.session")).toBeUndefined();
  expect(texts()).toEqual(["Look at the budget"]);
  await press(named("Start"));
  expect(host.store().get("focus.session")).toMatchObject({ title: "Look at the budget" });
  expect(mine()).toBeNull();
  await press(named("Finish early"));
  expect(texts()).toEqual(["Look at the budget"]);
});

it("Keep for later moves it to the person's own list on this computer, where it can become a task", async () => {
  host.state.actions.set("teamboard.task.create.v1", () => ({}));
  team.note("a", "me1", "Look at the budget", { id: "a:1", name: "Asha" });
  await mount();
  expect(kept()).toBeNull();
  await press(labelled("Keep the note from Asha for later"));
  expect(mine()).toBeNull();
  expect(said()).toContain("The note from Asha is kept for later.");
  expect(kept()?.querySelector("h2")?.textContent).toBe("Kept for later");
  expect(kept()?.querySelector("li")?.textContent).toMatch(/^Look at the budgetFrom AshaMake it a task/);
  expect(host.store().get("focus.parked")).toEqual([{ id: expect.stringMatching(/^note-1-\d+$/), text: "Look at the budget", at: NOW, from: "Asha" }]);
  expect(notes().map((n) => n.id)).toEqual(["read:a:1"]);
  await press(last("Make it a task"));
  expect(host.state.invokes.filter((i) => i.op === "invoke")).toMatchObject([{ action: "teamboard.task.create.v1", input: { title: "Look at the budget", assignee: "me" } }]);
  expect(host.store().has("focus.parked")).toBe(false);
});

it("with the lab off the list holds teammates' notes alone; with it on, all of it under one heading", async () => {
  host.store("acc/ws").set("focus.parked", [{ id: "t1", text: "My own", at: 1 }, { id: "note-1-1", text: "From her", at: 2, from: "Asha" }]);
  await mount();
  expect(kept()?.textContent).toContain("From her");
  expect(root.textContent).not.toContain("My own");
  act(() => { render(null, root); });
  host.state.settings = { labsParkThought: true };
  await mount();
  expect(kept()?.querySelector("h2")?.textContent).toBe("Parked thoughts");
  expect([...root.querySelectorAll(".parked-t")].map((t) => t.textContent)).toEqual(["My own", "From her"]);
});

it("a note that cannot be kept stays where it is, and says why", async () => {
  team.note("a", "me1", "Budget", { name: "Asha" });
  await mount();
  host.state.failKeys = /parked/;
  await press(labelled("Keep the note from Asha for later"));
  expect(texts()).toEqual(["Budget"]);
  expect(mine()?.querySelector("[role=alert]")?.textContent).toBe("The note from Asha could not be kept on this computer. Try again.");
  host.state.failKeys = undefined;
  host.store().set("focus.parked", Array.from({ length: 50 }, (_, i) => ({ id: `t${i}`, text: `x${i}`, at: i })));
  await act(async () => { host.emit("visibility", true); }); await flush();
  await press(labelled("Keep the note from Asha for later"));
  expect(mine()?.querySelector("[role=alert]")?.textContent).toBe("50 lines are kept already, the most Focus holds. Clear one to make room.");
  expect(notes()).toHaveLength(1);
  // Kept, but not cleared: said, and a second press keeps no second copy.
  host.store().delete("focus.parked");
  team.state.refuse = new Error("down");
  await press(labelled("Keep the note from Asha for later"));
  expect(mine()?.querySelector("[role=alert]")?.textContent).toBe("The note could not be cleared. Try again.");
  team.state.refuse = undefined;
  await press(labelled("Keep the note from Asha for later"));
  expect(host.store().get("focus.parked")).toHaveLength(1);
  expect(mine()).toBeNull();
});
