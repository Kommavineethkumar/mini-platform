// @vitest-environment happy-dom
// Who a message or a task is for, in Voice's own view: picked from the people there, told by Mini's "Hand to a teammate", and shown to
// them first. And words that are not lost: said while the box closes, and an answer that was removed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import { emptyVoiceSession, type VoiceSessionState } from "@mini/sdk/voice-session";
import { readSettings } from "../src/core/settings";
import type { DebriefPlatform } from "../src/session/debrief";
import type { Host } from "../src/platform/host";
import { portal, scopeOf } from "./teamRoom";

const h = vi.hoisted(() => ({ collab: undefined as unknown, kv: new Map<string, unknown>(), handed: 0, asked: 0, board: null as unknown, can: true, state: null as unknown as VoiceSessionState, calls: [] as [string, unknown][], answers: {} as Record<string, unknown>, toasts: [] as string[], /** Board takes tasks. */ tasks: null as null | Record<string, string>[], hold: null as null | Promise<void> }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const over: Record<string, unknown> = {
    kv: { get: async (k: string) => structuredClone(h.kv.get(k)), set: async (k: string, v: unknown) => { h.kv.set(k, structuredClone(v)); }, delete: async (k: string) => { h.kv.delete(k); }, compareExchange: async () => true },
    on: () => () => {}, activities: { onOpen: () => () => {} }, cap: async () => [], activeInterval: (f: () => void) => { if (h.tasks) f(); return () => {}; }, view: null, context: { workspace: "acct/ws_team" },
    actions: { list: async () => ([...(h.board ? ["teamboard.project.people.v1"] : []), ...(h.tasks ? ["teamboard.tasks.list.v1", "teamboard.task.create.v1"] : [])].map((id) => ({ id }))) }, invoke: async () => { h.asked++; await h.hold; return { status: "ok", output: { people: h.board } }; },
    call: async (action: string, input: Record<string, string>) => {
      const tasks = must(h.tasks);
      if (action === "teamboard.tasks.list.v1") return { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: structuredClone(tasks) };
      const task = { ...input, id: `tsk_${tasks.length + 1}`, columnId: "todo" }; tasks.push(task); return { task };
    },
    ui: { setTitle: () => {}, toast: (t: string) => { h.toasts.push(t); }, toastError: () => {}, openView: () => {} },
    shared: { did: () => {}, show: () => {}, onOpen: () => () => {}, onInfo: (f: (i: unknown) => void) => { f({ available: h.can }); return () => {}; }, handOver: () => { h.handed++; } },
  };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? h.collab : typeof k === "string" && k in over ? over[k] : Reflect.get(t, k)) }) };
});
vi.mock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: h.state, status: { state: "up" }, level: { current: 0 }, call: async (n: string, a: unknown) => { h.calls.push([n, a]); return h.answers[n]; } }) }));
vi.mock("../src/platform/mic", () => ({ listInputs: async () => [] }));
vi.mock("../src/platform/debrief-host", () => ({ createDebriefPlatform: () => ({ now: () => 0, newId: () => "d1", after: () => () => {}, canRecord: () => true, startRecording: async () => ({ stop: async () => ({ durationMs: 1000, peak: 1 }), cancel() {} }), projects: async () => [], members: async () => [] }) as unknown as DebriefPlatform }));
const { Main } = await import("../src/ui/Main");
const { openSayTeam } = await import("../src/session/sayTeam");
const { openHandoffTeam } = await import("../src/session/handoffTeam");
await import("../src/ui/Debrief");

const PEOPLE = [{ id: "usr_sam", name: "Sam" }, { id: "usr_priya", name: "Priya Nair" }, { id: "usr_lee1", name: "Lee Park", email: "lee@example.com" }, { id: "usr_lee2", name: "Lee Park", email: "park@example.com" }];
let root: HTMLElement, net: ReturnType<typeof portal>, theHost: Host;
const settled = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const draw = () => act(() => render(<Main host={theHost} settings={{ current: readSettings({}) }} />, root));
const show = async (scope: CollabScope = scopeOf("Sam")) => { const c = net.collab(scope); h.collab = c; await draw(); await settled(); await press("Debrief"); return c; };
const session = async (s: Partial<VoiceSessionState>) => { h.state = { ...h.state, ...s }; await draw(); await settled(); };
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error(`missing in ${document.body.textContent}`); return v; };
const nameOf = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button, [role=tab]")].find((b) => nameOf(b).startsWith(text));
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no button "${text}" in ${document.body.textContent}`); b.focus(); await act(() => b.click()); await settled(); };
const write = async (el: HTMLTextAreaElement | HTMLInputElement, v: string) => { await act(() => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settled(); };
const dialog = () => must(document.querySelector<HTMLElement>('[role="dialog"]'));
const words = () => must(dialog().querySelector("textarea")), who = () => must(dialog().querySelector("input"));
const offered = () => [...document.querySelectorAll(".who-pick button")].map(nameOf);
const status = () => document.querySelector(".who-said")?.textContent;
const sent = () => [...net.rows.values()].filter((r) => !r.tomb).map((r) => r.value);
const said = () => root.textContent ?? "";
const say = async (text: string) => { await press("Say something to the team"); await write(words(), text); };
/** Starts to speak into the box on screen. */
const speak = async (n = 1) => { h.answers.dictate = { n }; await press("Speak"); await session({ n, phase: "listening", interim: "" }); };
const writtenDown = async (text: string) => { h.answers.dictated = { text }; await session({ phase: "thinking" }); await session({ phase: "off" }); };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_600_000 });
  root = document.createElement("div"); document.body.append(root); net = portal();
  theHost = { platform: { webSpeech: null, tts: null, now: () => Date.now(), after: () => () => {} }, agentInstalled: () => true, refreshAgent: async () => true, speech: async () => ({ listeners: [], speakers: [] }), packs: async () => { throw new Error("none"); }, browserVoice: false } as unknown as Host;
  Object.assign(h, { handed: 0, asked: 0, board: PEOPLE, can: true, calls: [], toasts: [], tasks: null, hold: null, state: emptyVoiceSession(), answers: { reading: { ok: true } } }); h.kv.clear();
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); document.body.textContent = ""; vi.useRealTimers(); });

it("offers the person a name fits, keeps who was picked beside the name, and lets go of them when the name is written over", async () => {
  await show(); await say("The room moved."); expect(offered()).toEqual([]); expect(h.asked).toBe(0);
  await write(who(), "pri"); expect(offered()).toEqual(["For Priya Nair"]); expect(must(button("For Priya")).textContent).toBe("Priya Nair?");
  await press("For Priya Nair"); expect(who().value).toBe("Priya Nair"); expect(document.activeElement).toBe(who()); expect(offered()).toEqual([]); expect(status()).toBe("Priya Nair sees it as “For you”.");
  await write(who(), "Priya Nai"); expect(offered()).toEqual(["For Priya Nair"]); await press("For Priya Nair");
  await press("Send to the team"); expect(sent()).toEqual([{ v: 1, by: "Sam", text: "The room moved.", to: "Priya Nair", toId: "usr_priya" }]); expect(h.asked).toBe(1);
  expect(said()).toContain("From you · For Priya Nair");
});

it("says when two fit and tells them apart, and a name that fits nobody goes as it is, said as such", async () => {
  await show(); await say("Hi"); await write(who(), "Lee");
  expect(status()).toBe("2 people fit. Pick one, or type more of the name."); expect(offered()).toEqual(["For Lee Park (lee@example.com)", "For Lee Park (park@example.com)"]);
  await write(who(), "Pryia"); expect(offered()).toEqual([]); expect(status()).toBe("Nobody else in Design is called “Pryia”. It goes as it is written.");
  await press("Send to the team"); expect(sent()).toEqual([{ v: 1, by: "Sam", text: "Hi", to: "Pryia" }]);
});

it("without Board offers who wrote here before, and does not claim to know everybody", async () => {
  h.board = null;
  const kim = must(await openSayTeam(net.collab(scopeOf("Kim")))); await kim.send("a", { text: "Lunch", to: "" });
  await show(); await say("Hi"); await write(who(), "Kim"); expect(offered()).toEqual(["For Kim"]);
  await write(who(), "Priya"); expect(status()).toBe("Voice does not know “Priya” yet. It goes as it is written, for whoever is called that.");
  kim.close();
});

it("two called Sam: only the one who was picked has it as theirs", async () => {
  const kim = must(await openSayTeam(net.collab(scopeOf("Kim")))); await kim.send("a", { text: "Bring the keys", to: "Sam", toId: "usr_other" }); await kim.send("b", { text: "Bring the ladder", to: "Sam", toId: "usr_sam" });
  await show(); const row = (t: string) => must([...root.querySelectorAll(".say-list li")].find((li) => li.textContent?.includes(t))).textContent;
  expect(row("ladder")).toContain("From Kim · For you"); expect(row("keys")).toContain("From Kim · For Sam"); kim.close();
});

it("tells the person by Mini's own hand-over, on a press, once, and only where Mini offers it and the message has gone", async () => {
  await show(); await say("Hi"); await write(who(), "Priya"); await press("For Priya Nair"); expect(button("Hand it")).toBeUndefined();
  await press("Send to the team"); expect(h.handed).toBe(0);
  await press("Hand it to Priya Nair…"); expect(h.handed).toBe(1); expect(said()).toContain("Your message"); await settled(); expect(h.handed).toBe(1);
  await press("Hand it to Priya Nair…"); expect(h.handed).toBe(2);
  await press("All messages"); await act(() => net.connect(false)); await say("Later"); await write(who(), "Priya"); await press("Send to the team");
  expect(said()).toContain("waits on this device"); expect(button("Hand it")).toBeUndefined();
});

it("says before the press that Mini asks for the person again", async () => {
  await show(); await say("Hi"); await write(who(), "Priya"); await press("For Priya Nair"); await press("Send to the team"); await press("Hand it to Priya Nair…");
  expect(said()).toContain("Pick Priya Nair in the list that opens. They get a notification.");
});

it("says so when Mini cannot hand it over, and offers it no more on the message", async () => {
  h.can = false; await show(); await say("Hi"); await write(who(), "Priya"); await press("Send to the team"); expect(said()).toContain("Sent.");
  const later = vi.spyOn(globalThis, "setTimeout"); await press("Hand it to Priya…"); expect([h.handed, button("Hand it")]).toEqual([0, undefined]);
  const late = must(later.mock.calls.find(([, ms]) => ms === 6000))[0] as () => void; later.mockRestore();
  await act(() => late()); expect(said()).toContain("Mini could not look up your teammates. Everyone here can still read your message.");
});

it("picks who a handoff's task is for in the same way, from the name that was said", async () => {
  await show(); await write(must(root.querySelector("textarea")), "Priya will write the runbook."); await press("Make a draft from this text"); await settled();
  expect(must(root.querySelector<HTMLInputElement>(".task-who input")).value).toBe("Priya"); expect(offered()).toEqual(["For Priya Nair"]);
  await press("For Priya Nair"); await press("Preview what will be shared"); expect(said()).toContain("Priya Nair"); await press("Share with the workspace");
  expect(sent()).toMatchObject([{ tasks: [{ text: "Priya will write the runbook", for: "Priya Nair", forId: "usr_priya" }] }]);
  const list = must(root.querySelector<HTMLElement>('[aria-labelledby="ho-home-title"] li button')); await act(() => list.click()); await settled();
  await press("Hand it to Priya Nair…"); expect(h.handed).toBe(1);
});

const NOTES = { title: "Friday notes", summary: [], questions: [], tasks: [
  { id: "t1", text: "Runbook", for: "Priya Nair", forId: "usr_priya" }, { id: "t2", text: "Room", for: "priya nair" }, { id: "t3", text: "Vendor", for: "Lee Park" },
  { id: "t4", text: "Slides", for: "Priya" }, { id: "t5", text: "Badge", for: "Priya Nair", forId: "usr_gone" }, { id: "t6", text: "Lunch" }] };
const chosen = () => [...dialog().querySelectorAll("select")].map((s) => s.options[s.selectedIndex]?.textContent);
const choose = async (task: string, id: string) => { const s = must(dialog().querySelector<HTMLSelectElement>(`select[aria-label="Who “${task}” is for"]`)); await act(() => { s.value = id; s.dispatchEvent(new Event("change", { bubbles: true })); }); };
const openNotes = async () => { await show(); await act(() => must(root.querySelector<HTMLElement>('[aria-labelledby="ho-home-title"] li button')).click()); await settled(); };

it("puts a handoff's tasks on the Board for whom they plainly are, leaves the rest to be chosen, and sends only what the press shows", async () => {
  h.tasks = []; const kim = must(await openHandoffTeam(net.collab(scopeOf("Kim")))); await kim.share("k", NOTES);
  await openNotes(); expect(h.asked).toBe(0); await press("Put on the Board…"); expect(h.asked).toBe(1);
  expect(chosen()).toEqual(["Priya Nair", "Priya Nair", "Nobody yet", "Nobody yet", "Nobody yet", "Nobody yet"]);
  expect([...dialog().querySelectorAll(".who-said")].map((p) => p.textContent)).toEqual(["The task says it is for “Lee Park”. 2 people here are called that.", "The task says it is for “Priya”.", "The task says it is for “Priya Nair”."]);
  expect([...must(dialog().querySelector("select")).options].map((o) => o.textContent)).toEqual(["Nobody yet", "Lee Park (lee@example.com)", "Lee Park (park@example.com)", "Priya Nair", "Sam (you)"]);
  await choose("Room", ""); await choose("Vendor", "usr_lee2"); await choose("Lunch", "usr_sam");
  expect([h.tasks.length, net.rows.size]).toEqual([0, 1]); expect(chosen().slice(1, 3)).toEqual(["Nobody yet", "Lee Park (park@example.com)"]);
  await press("Put 6 on the Board");
  expect(h.tasks.map((t) => [t.title, t.assignee])).toEqual([["Runbook", "user:usr_priya"], ["Room", undefined], ["Vendor", "user:usr_lee2"], ["Slides", undefined], ["Badge", undefined], ["Lunch", "user:usr_sam"]]);
  // Nobody was chosen on purpose for the second; the name nobody was found for is still there to read.
  expect(h.tasks.map((t) => /For (.*)\.$/m.exec(t.notes.split("\n\n").slice(2).join("\n"))?.[1])).toEqual([undefined, undefined, undefined, "Priya", "Priya Nair", undefined]);
  expect(kim.list()[0]?.tasks.map((t) => [t.for, t.taken?.by, t.taken?.onBoard?.id])).toEqual(NOTES.tasks.map((t, i) => [t.for, "Sam", `tsk_${i + 1}`])); kim.close();
});

it("a task this person took is theirs until they give it to somebody, also when it is the only one", async () => {
  h.tasks = []; const kim = must(await openHandoffTeam(net.collab(scopeOf("Kim")))); await kim.share("k", { ...NOTES, tasks: NOTES.tasks.slice(0, 1) });
  await openNotes(); await press("Take “Runbook”"); await press("Put on the Board…"); expect(chosen()).toEqual(["Sam (you)"]);
  await choose("Runbook", "usr_priya"); await press("Put on the Board"); expect(h.tasks).toEqual([]);
  await act(() => must([...dialog().querySelectorAll("button")].at(-1)).click()); await settled();
  expect(h.tasks.map((t) => t.assignee)).toEqual(["user:usr_priya"]); expect(kim.list()[0]?.tasks[0]?.taken).toMatchObject({ by: "Sam", onBoard: { id: "tsk_1" } }); kim.close();
});

it("until the people are known each goes to whoever was picked for it, and a list that comes after the press changes nobody", async () => {
  h.tasks = []; let come = () => {}; h.hold = new Promise((r) => { come = r; });
  const kim = must(await openHandoffTeam(net.collab(scopeOf("Kim")))); await kim.share("k", { ...NOTES, tasks: NOTES.tasks.slice(0, 2) });
  await openNotes(); await press("Put on the Board…"); expect(chosen()).toEqual([]); expect(dialog().textContent).toContain("For Priya Nair"); expect(dialog().textContent).toContain("For nobody yet. The task says it is for “priya nair”.");
  await press("Put 2 on the Board"); await act(async () => { come(); }); await settled();
  expect(h.tasks.map((t) => t.assignee)).toEqual(["user:usr_priya", undefined]); kim.close();
});

it("gathers this person's tasks from every handoff above the messages, all of them in view", async () => {
  const kim = must(await openHandoffTeam(net.collab(scopeOf("Kim")))), tasks = (n: number, forId: string) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, text: `Task ${forId} ${i + 1}`, for: "Sam", forId }));
  for (const [id, n] of [["a", 4], ["b", 3]] as const) await kim.share(id, { title: `Notes ${id}`, summary: [], questions: [{ id: "q1", text: "Who?" }], tasks: [...tasks(n, "usr_sam"), { id: "x", text: "Not mine", for: "Sam", forId: "usr_other" }] });
  await show(); const open = must(root.querySelector('[aria-labelledby="ho-open-title"]'));
  expect(open.textContent).toContain("7 tasks for you"); expect(open.querySelectorAll("li")).toHaveLength(7); expect(open.textContent).not.toContain("Not mine"); expect(button("Show 2 more that are still open")).toBeDefined();
  expect(open.compareDocumentPosition(must(root.querySelector('[aria-labelledby="say-title"]'))) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const line = must(open.querySelector<HTMLElement>("li button")); await act(() => line.click()); await settled(); await press("All handoffs");
  expect(document.activeElement?.closest('[aria-labelledby="ho-open-title"]')).not.toBeNull(); kim.close();
});

it("words still being said when the message box closes are there when it opens again", async () => {
  await show(); await say("Half"); await speak(); h.calls = [];
  await press("Keep for later"); expect(h.calls.map(([n]) => n)).toEqual(["done"]);
  await writtenDown("a thought"); await press("Finish your message"); expect(words().value).toBe("Half a thought"); expect(net.rows.size).toBe(0);
});

it("and go to the workspace they were said in, not to the one that is open by then", async () => {
  const c = await show(); await say("Half"); await speak();
  const elsewhere = { ...scopeOf("Sam"), key: "w:acc/org/ws_2", workspaceId: "ws_2", label: { workspace: "Sales" } } as CollabScope;
  await act(() => c.setScope(elsewhere)); await settled(); await writtenDown("a thought");
  expect(said()).toContain("Messages in Sales"); expect(button("Finish your message")).toBeUndefined();
  await act(() => c.setScope(scopeOf("Sam"))); await settled(); await press("Finish your message"); expect(words().value).toBe("Half a thought");
});

it("an answer keeps what is still being said when the person goes back, lets go of it on Cancel, and says when it could not be written down", async () => {
  const kim = must(await openSayTeam(net.collab(scopeOf("Kim")))); await kim.send("a", { text: "Who has the keys?", to: "" });
  await show(); const open = async () => { const b = must(root.querySelector<HTMLElement>(".say-list li button")); await act(() => b.click()); await settled(); };
  await open(); await press("Answer"); await speak(1); await press("All messages"); await writtenDown("Lee has them");
  await open(); await press("Finish your answer"); expect(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")).value).toBe("Lee has them");
  await press("Speak"); h.calls = []; h.answers.dictate = { n: 2 }; await session({ phase: "off" }); await session({ n: 2, phase: "listening" });
  await press("Cancel"); await writtenDown("until Friday"); expect(button("Finish your answer")).toBeUndefined(); expect(button("Answer")).toBeDefined();
  await press("Answer"); await speak(3); await press("All messages"); await session({ phase: "error", error: { kind: "network", message: "x" } as never });
  expect(h.toasts).toEqual(["Voice could not write down the last thing you said."]); expect(sent()).toHaveLength(1); kim.close();
});

it("an answer that was removed comes back on Undo, under a message and under a handoff's question", async () => {
  const kim = must(await openSayTeam(net.collab(scopeOf("Kim")))), notes = must(await openHandoffTeam(net.collab(scopeOf("Kim"))));
  await kim.send("a", { text: "Who has the keys?", to: "" }); await notes.share("k", { title: "Notes", summary: [], questions: [{ id: "q1", text: "Who owns it?" }], tasks: [] });
  await show();
  for (const [list, back, open] of [[".say-list", "All messages", "Answer"], ['[aria-labelledby="ho-home-title"]', "All handoffs", "Answer “"]] as const) {
    const row = must(root.querySelector<HTMLElement>(`${list} li button`)); await act(() => row.click()); await settled();
    await press(open); await write(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")), "Lee does"); await press("Share answer");
    await press("Remove your answer"); expect(root.querySelector(".ho-answers")).toBeNull(); expect(said()).toContain("Your answer is removed."); expect(nameOf(must(document.activeElement))).toBe("Undo removing your answer");
    await press("Undo removing"); expect(root.querySelector(".ho-answers")?.textContent).toContain("Lee does"); expect(button("Undo removing")).toBeUndefined(); expect(root.contains(document.activeElement)).toBe(true);
    await press(back);
  }
  expect([kim.list()[0]?.answers[0]?.text, notes.list()[0]?.questions[0]?.answers[0]?.text]).toEqual(["Lee does", "Lee does"]); kim.close(); notes.close();
});
