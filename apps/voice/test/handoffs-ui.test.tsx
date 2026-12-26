// @vitest-environment happy-dom
// Handing off to a workspace and reading what others handed off, in the view, with a teammate in the same room.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabScope } from "@mini/types";
import type { HandoffTeam } from "../src/session/handoffTeam";
import type { DebriefPlatform } from "../src/session/debrief";
import { PERSONAL, portal, scopeOf } from "./teamRoom";

const frame = vi.hoisted(() => ({ collab: undefined as unknown, kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (original) => {
  const real = await original<typeof import("@mini/sdk")>();
  const kv = { get: async (k: string) => frame.kv.get(k), set: async (k: string, v: unknown) => { frame.kv.set(k, v); } };
  return { ...real, mini: new Proxy(real.mini, { get: (t, k) => (k === "collab" ? frame.collab : k === "kv" ? kv : Reflect.get(t, k)) }) };
});
const { Debrief } = await import("../src/ui/Debrief");
const { useHandoffs } = await import("../src/ui/useHandoffs");
const { ModeNav } = await import("../src/ui/Main");
const { openHandoffTeam } = await import("../src/session/handoffTeam");

const TEXT = "We finished the export pipeline. The admin password is hunter2hunter2. Who owns the rota? Priya will write the runbook.";
const CONTENT = { title: "Friday notes", summary: ["The export runs."], questions: [{ id: "q1", text: "Who owns the rota?" }], tasks: [{ id: "t1", text: "Write the runbook", for: "Priya" }] };
const platform: DebriefPlatform = {
  now: () => 0, newId: () => `d${Math.random().toString(36).slice(2, 9)}`, after: () => () => {}, canRecord: () => true,
  startRecording: async () => { throw new Error("not here"); }, projects: async () => [], members: async () => [], createItem: async () => { throw new Error("not Board"); },
};
const settled = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
let root: HTMLElement, net: ReturnType<typeof portal>;
const App = ({ debrief = true }: { debrief?: boolean }) => { const v = useHandoffs(); return <main><ModeNav section={debrief ? "debrief" : "live"} fresh={v.fresh} onSection={() => {}} />{debrief && <Debrief platform={platform} handoffs={v} />}</main>; };
const show = async (scope: CollabScope, debrief = true) => { const c = net.collab(scope); frame.collab = c; await act(() => render(<App debrief={debrief} />, root)); await settled(); return c; };
const hide = () => act(() => render(null, root));
const button = (text: string, within: ParentNode = document) => [...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").includes(text));
const press = async (text: string, within?: ParentNode) => { const b = button(text, within); if (!b) throw new Error(`no button "${text}" in ${root.textContent}`); b.focus(); await act(() => b.click()); await settled(); };
const write = async (el: HTMLTextAreaElement | HTMLInputElement, v: string) => { await act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const teammate = async (name = "Kim"): Promise<HandoffTeam> => must(await openHandoffTeam(net.collab(scopeOf(name))));
const said = () => root.textContent ?? "";
/** The list of handoffs, without what is still open in them. */
const handoffs = () => must(root.querySelector('[aria-labelledby="ho-home-title"]'));
const stillOpen = () => root.querySelector('[aria-labelledby="ho-open-title"]');
const points = () => [...(stillOpen()?.querySelectorAll("li") ?? [])].map((li) => [li.querySelector(".mini-lr-title")?.textContent, li.querySelector(".mini-lr-sub")?.textContent]);
/** The one that has to be there. */
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error(`missing in ${root.textContent}`); return v; };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_600_000 }); root = document.createElement("div"); document.body.append(root); net = portal(); frame.kv.clear(); });
afterEach(async () => { await hide(); root.remove(); document.body.textContent = ""; vi.useRealTimers(); });

describe("handing off to a workspace", () => {
  it("needs no project: the workspace is where it goes, the preview is the whole of it, and a teammate has it after Share", async () => {
    const kim = await teammate();
    await show(scopeOf("Sam"));
    expect(said()).toContain("No handoffs yet.");
    await write(must(root.querySelector("textarea")), TEXT);
    await press("Make a draft");
    expect(said()).toContain("Everyone in Design");
    expect(said()).not.toContain("no team projects");
    expect(must(root.querySelector<HTMLInputElement>('input[aria-label="Who “Priya will write the runbook” is for"]')).value).toBe("Priya");
    await press("Preview what will be shared");
    const preview = must(root.querySelector('[aria-label="Preview"]')).textContent ?? "";
    expect(preview).toContain("Exactly what everyone in Design will see"); expect(preview).toContain("The recording is never shared. Your name goes with it.");
    expect(preview).not.toContain("hunter2");
    expect(net.rows.size).toBe(0);
    await press("Share with the workspace");
    expect(said()).toContain("Shared with everyone in Design. The recording and draft are gone.");
    const [got] = kim.list();
    expect(got).toMatchObject({ by: "Sam", open: 1, tasks: [{ text: "Priya will write the runbook", for: "Priya" }] });
    for (const t of [got.title, ...got.summary, ...got.questions.map((q) => q.text), ...got.tasks.map((x) => x.text)]) expect(preview).toContain(t);
    expect(said()).toContain("1 open question");
    expect(root.querySelector(".ho-new")).toBeNull();
  });

  it("offers Board projects beside it, and a discarded draft leaves nothing", async () => {
    const was = platform.projects; platform.projects = async () => [{ id: "prj_1", name: "Apollo" }];
    try {
      await show(scopeOf("Sam"));
      await write(must(root.querySelector("textarea")), TEXT); await press("Make a draft");
      const to = must(root.querySelector<HTMLSelectElement>('select[aria-label="Share to"]'));
      expect([...to.options].map((o) => o.text)).toEqual(["Everyone in Design", "Apollo"]);
      expect(to.selectedIndex).toBe(0);
      await act(() => { to.value = "prj_1"; to.dispatchEvent(new Event("change", { bubbles: true })); }); await settled();
      await press("Preview what will be shared");
      expect(said()).toContain("Exactly what Apollo will receive");
      await press("Back to the draft"); await press("Discard draft");
      expect(net.rows.size).toBe(0);
    } finally { platform.projects = was; }
  });

  it("a person's own workspace shows none of this and opens no room", async () => {
    await show(PERSONAL);
    expect(root.querySelector(".ho-home")).toBeNull();
    expect(said()).not.toMatch(/Handoffs/);
    expect(net.open).toBe(0);
    await write(must(root.querySelector("textarea")), TEXT); await press("Make a draft");
    expect(said()).toContain("To hand them to a team, add a project in Board.");
    expect(said()).not.toContain("Share to");
  });

  it("closes its room with the view, and follows the workspace", async () => {
    const c = await show(scopeOf("Sam"));
    expect(net.open).toBe(1);
    await act(() => c.setScope(PERSONAL)); await settled();
    expect([net.open, root.querySelector(".ho-home")]).toEqual([0, null]);
    await act(() => c.setScope(scopeOf("Sam"))); await settled();
    expect(net.open).toBe(1);
    await hide();
    expect(net.open).toBe(0);
  });
});

describe("a handoff someone shared", () => {
  it("is marked as new on the way in until it was looked at, on this device only", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam"), false);
    const tab = () => root.querySelectorAll('[role="tab"]')[2].textContent;
    expect(tab()).toBe("Debrief, new handoff");
    const before = net.rows.size;
    await show(scopeOf("Sam"));
    expect(tab()).toBe("Debrief");
    expect(root.querySelector(".ho-new")?.textContent).toBe(", New");
    await press("Friday notes"); await press("All handoffs");
    expect(root.querySelector(".ho-new")).toBeNull();
    expect(net.rows.size).toBe(before);
    await hide(); await show(scopeOf("Sam"), false);
    expect(tab()).toBe("Debrief");
  });

  it("is answered by several people, taken by one, and the keyboard stays on the line", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam"));
    await press("Friday notes", handoffs());
    expect(document.activeElement).toBe(root.querySelector(".ho-back"));
    expect(said()).toContain("For Priya"); expect(said()).not.toContain("Transcript"); expect(button("Stop sharing")).toBeUndefined();
    await press("Answer “Who owns the rota?”");
    const box = must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea"));
    expect(document.activeElement).toBe(box);
    await write(box, "I do, until May");
    await act(async () => { await kim.answer(kim.list()[0].key, "q1", "Lee knows"); }); await settled();
    expect(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")).value).toBe("I do, until May");
    await press("Share answer");
    expect([...root.querySelectorAll(".ho-answers .ho-text")].map((e) => e.textContent).sort()).toEqual(["I do, until May", "Lee knows"]);
    expect(said()).toContain("Answered");
    expect(must(root.querySelector(".ho-item")).contains(document.activeElement)).toBe(true);
    await press("Take “Write the runbook”");
    expect(said()).toContain("You took this"); expect(kim.list()[0].tasks[0].taken?.by).toBe("Sam");
    await press("Let go of “Write the runbook”");
    await act(async () => { await kim.take(kim.list()[0].key, "t1"); }); await settled();
    expect(said()).toContain("Kim took this"); expect(button("Take “Write the runbook”")).toBeUndefined();
    await press("Remove your answer");
    expect(kim.list()[0].questions[0].answers.map((a) => a.text)).toEqual(["Lee knows"]);
  });

  it("says who was first when two people took a task at once", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam")); await press("Friday notes");
    const b = must(button("Take “Write the runbook”"));
    await act(async () => { void kim.take(kim.list()[0].key, "t1"); b.click(); }); await settled();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Kim took this first.");
  });

  it("goes away for everyone when its author stops sharing, after a question, and says so to whoever had it open", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam")); await press("Friday notes");
    await act(async () => { await kim.stop(kim.list()[0].key); }); await settled();
    expect(said()).toContain("This handoff is no longer shared."); expect(said()).not.toContain("rota");
    await press("All handoffs");
    expect(said()).toContain("No handoffs yet.");

    const sam = await teammate("Sam"); await act(async () => { await sam.share("s1", { ...CONTENT, title: "Mine" }); }); await settled();
    await press("Mine"); await press("Mark as settled"); expect(said()).toContain("Settled");
    await press("Open again"); expect(kim.list()[0].open).toBe(1);
    await press("Stop sharing");
    const dialog = must(document.querySelector('[role="alertdialog"]'));
    expect(dialog.textContent).toContain("It goes away for everyone in Design"); expect(kim.list()).toHaveLength(1);
    await press("Stop sharing", dialog);
    expect(kim.list()).toEqual([]);
    expect(root.querySelector(".hist-status")?.textContent).toBe("You stopped sharing “Mine”.");
    expect(root.contains(document.activeElement)).toBe(true);
  });

  it("without a connection says so once, and beside what waits", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam"));
    await act(() => net.connect(false)); await settled();
    expect(said().match(/You are offline/g)).toHaveLength(1);
    await press("Friday notes"); await press("Take “Write the runbook”");
    expect(said()).toContain("You took this · Waiting to send");
    await press("All handoffs");
    await write(must(root.querySelector("textarea")), TEXT); await press("Make a draft"); await press("Preview what will be shared"); await press("Share with the workspace");
    expect(said()).toContain("waits on this device until then.");
    expect(kim.list()).toHaveLength(1);
    await act(() => net.connect(true)); await settled();
    expect(said()).not.toMatch(/offline|Waiting to send|waits on this device/); expect(said()).toContain("Shared with everyone in Design."); expect(kim.list()).toHaveLength(2);
  });

  it("gives back what waited for a connection and was then refused: the handoff as a draft, the answer in its box", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam"));
    await act(() => net.connect(false)); await settled();
    await press("Friday notes"); await press("Answer “Who owns the rota?”");
    await write(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")), "I do, until May"); await press("Share answer");
    await press("All handoffs");
    await write(must(root.querySelector("textarea")), TEXT); await press("Make a draft"); await press("Preview what will be shared"); await press("Share with the workspace");
    net.refuse = "too_large";
    await act(() => net.connect(true)); await settled();
    expect(said()).toMatch(/“Debrief [^”]*\d{4}” could not be shared, so it is a draft again\. Nothing is lost\./);
    expect(said()).not.toContain("Shared with everyone");
    expect([...root.querySelectorAll<HTMLTextAreaElement>(".deb-draft .line-grow textarea")].map((t) => t.value)).toEqual(["We finished the export pipeline.", "Who owns the rota?", "Priya will write the runbook"]);
    expect(must(root.querySelector<HTMLInputElement>('input[aria-label^="Who “Priya"]')).value).toBe("Priya");
    expect(kim.list()).toHaveLength(1); expect(kim.list()[0].open).toBe(1);
    net.refuse = "";
    await press("Preview what will be shared"); await press("Share with the workspace");
    expect(kim.list()).toHaveLength(2);
    await press("Friday notes");
    expect(said()).toContain("Your answer could not be shared, so its words are kept here.");
    await press("Finish your answer to “Who owns the rota?”");
    expect(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")).value).toBe("I do, until May");
    await press("Share answer");
    expect(said()).not.toContain("could not be shared");
    expect(must(kim.list().find((h) => h.title === "Friday notes")).questions[0].answers.map((a) => a.text)).toEqual(["I do, until May"]);
  });

  it("keeps a half written answer while the person looks at something else, until it is shared or cancelled", async () => {
    const kim = await teammate(); await kim.share("k1", { ...CONTENT, questions: [...CONTENT.questions, { id: "q2", text: "Launch in May?" }] });
    await show(scopeOf("Sam")); await press("Friday notes"); await press("Answer “Who owns the rota?”");
    const box = () => must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea"));
    await write(box(), "Lee, I think");
    await press("Answer “Launch in May?”"); expect(box().value).toBe("");
    await press("All handoffs"); await act(() => render(<App debrief={false} />, root)); await act(() => render(<App />, root)); await settled();
    await press("Friday notes"); await press("Finish your answer to “Who owns the rota?”");
    expect(box().value).toBe("Lee, I think");
    await press("Cancel");
    await press("Answer “Who owns the rota?”"); expect(box().value).toBe("");
    expect(kim.list()[0].questions.every((q) => q.answers.length === 0)).toBe(true);
  });

  it("follows the person to another workspace and back: what was open there is not, and no room is left open", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    const c = await show(scopeOf("Sam")), open = net.open;
    await press("Friday notes");
    await act(() => { c.setScope(PERSONAL); c.setScope(scopeOf("Sam")); }); await settled();
    expect(said()).toContain("Friday notes"); expect(said()).not.toContain("no longer shared"); expect(button("Record a debrief")).toBeDefined();
    expect(net.open).toBe(open);
    await press("Friday notes"); await press("Take “Write the runbook”");
    expect(kim.list()[0].tasks[0].taken?.by).toBe("Sam");
    await act(() => c.setScope(PERSONAL)); await settled();
    expect(said()).not.toMatch(/Handoffs in|no longer shared|Friday/); expect(net.open).toBe(open - 1);
  });

  it("an answer half written when the handoff goes is still there to copy", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam")); await press("Friday notes"); await press("Answer “Who owns the rota?”");
    await write(must(root.querySelector<HTMLTextAreaElement>(".ho-form textarea")), "I do, until May");
    await act(async () => { await kim.stop(kim.list()[0].key); }); await settled();
    expect(said()).toContain("This handoff is no longer shared."); expect(said()).toContain("I do, until May");
  });

  it("a handoff that could not go keeps waiting to be a draft while the person looks at another workspace", async () => {
    const c = await show(scopeOf("Sam")); await act(() => net.connect(false)); await settled();
    await write(must(root.querySelector("textarea")), "The first one is done."); await press("Make a draft"); await press("Preview what will be shared"); await press("Share with the workspace");
    // Another draft is being written when the first is refused, so it has to wait.
    await write(must(root.querySelector("textarea")), "The second one is not."); await press("Make a draft");
    net.refuse = "too_large"; await act(() => net.connect(true)); await settled(); net.refuse = "";
    await act(() => { c.setScope(PERSONAL); }); await settled(); await act(() => { c.setScope(scopeOf("Sam")); }); await settled();
    await press("Discard draft");
    expect(said()).toContain("could not be shared, so it is a draft again."); expect(must(root.querySelector<HTMLTextAreaElement>(".deb-draft .line-grow textarea")).value).toBe("The first one is done.");
  });

  it("does not say that something is shared or done for everyone while it waits for a connection", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam")); await press("Friday notes"); await act(() => net.connect(false)); await settled();
    await press("Take “Write the runbook”"); await press("Done: “Write the runbook”");
    expect(said()).not.toContain("Everyone here can see it."); expect(said()).toContain("It goes out when you are back online.");
  });

  it("a handoff pressed the moment the list appears stays open", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam"), false);
    // Not in act(): the press comes before what the page does after it is drawn.
    render(<App />, root); must(button("Friday notes")).click(); await settled();
    expect(said()).toContain("All handoffs");
  });

  it("says which handoff goes when this one is more than a person can share", async () => {
    const sam = await teammate("Sam");
    for (let i = 0; i < 20; i++) await sam.share(`s${i}`, { ...CONTENT, title: `Day ${i}` });
    await show(scopeOf("Sam"));
    await write(must(root.querySelector("textarea")), TEXT); await press("Make a draft"); await press("Preview what will be shared");
    expect(must(root.querySelector('[aria-label="Preview"]')).textContent).toContain("your oldest one, “Day 0”, is taken away when you share this.");
    await press("Share with the workspace");
    expect(sam.list().map((h) => h.title)).not.toContain("Day 0"); expect(sam.list()).toHaveLength(20);
  });

  it("a task is done when the one who took it says so, for everyone, and that can be taken back", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Sam")); await press("Friday notes", handoffs());
    expect(button("Done: “Write the runbook”")).toBeUndefined();
    await press("Take “Write the runbook”");
    const value = () => net.rows.get("c~usr_kim~k1~t1")?.value;
    expect(value()).toEqual({ v: 1, by: "Sam" });
    await press("Done: “Write the runbook”");
    expect(value()).toEqual({ v: 1, by: "Sam", done: true });
    expect(said()).toContain("You finished this · "); expect(button("Let go of")).toBeUndefined();
    expect(document.activeElement).toBe(button("Not done yet: “Write the runbook”"));
    expect(kim.list()[0]).toMatchObject({ left: 0, open: 1, finished: false });
    expect(root.querySelector(".ho-card header")?.textContent).not.toContain("Finished");
    await act(async () => { await kim.answer(kim.list()[0].key, "q1", "Lee"); }); await settled();
    expect(root.querySelector(".ho-card header")?.textContent).toContain("Finished");
    await press("All handoffs");
    expect(handoffs().querySelector("[data-finished]")?.textContent).toBe("Friday notes");
    expect(handoffs().querySelector("li")?.textContent).toMatch(/Finished$/);
    expect(stillOpen()).toBeNull();
    await press("Friday notes"); await press("Not done yet");
    expect(value()).toEqual({ v: 1, by: "Sam" }); expect(said()).toContain("You took this");
    await press("All handoffs");
    expect(root.querySelector("[data-finished]")).toBeNull(); expect(handoffs().textContent).toContain("1 open task");
  });

  it("shows a teammate's finished task with who and when, and nothing to press on it", async () => {
    const kim = await teammate(); const h = await kim.share("k1", CONTENT); await kim.take(h, "t1"); await kim.finish(h, "t1", true);
    await show(scopeOf("Sam")); await press("Friday notes", handoffs());
    const task = must([...root.querySelectorAll(".ho-item")].find((li) => li.textContent?.includes("runbook")));
    expect(task.textContent).toMatch(/Kim finished this · .+Done$/); expect(task.querySelector("button")).toBeNull();
  });

  it("lists what is still open for this person, and each line opens its handoff there and comes back to it", async () => {
    const kim = await teammate(); await kim.share("k1", { ...CONTENT, tasks: [...CONTENT.tasks, { id: "t2", text: "Check the backups" }, { id: "t3", text: "Call the vendor", for: "sam" }, { id: "t4", text: "Send the invoice" }] });
    const before = net.rows.size;
    await show(scopeOf("Sam"));
    await act(async () => { await kim.take(kim.list()[0].key, "t4"); }); await settled();
    expect(points()).toEqual([["Call the vendor", "For you · Friday notes"], ["Check the backups", "Free to take · Friday notes"], ["Who owns the rota?", "No answer yet · Friday notes"]]);
    await press("Check the backups");
    const line = must(document.activeElement);
    expect(line.classList.contains("ho-item")).toBe(true); expect(line.textContent).toContain("Check the backups");
    await press("All handoffs");
    expect(document.activeElement?.textContent).toContain("Free to take");
    await press("Check the backups"); await press("Take “Check the backups”"); await press("All handoffs");
    expect(points()[0]).toEqual(["Check the backups", "You took this · Friday notes"]);
    await press("Check the backups"); await press("Done: “Check the backups”"); await press("All handoffs");
    expect(points().map((p) => p[0])).toEqual(["Call the vendor", "Who owns the rota?"]);
    expect(document.activeElement).toBe(button("Friday notes", handoffs())); // its line is gone, so the handoff it was in
    await press("Who owns the rota?");
    expect(document.activeElement?.textContent).toContain("Who owns the rota?");
    expect(net.rows.size).toBe(before + 2); // Kim's take and Sam's: looking wrote nothing
  });

  it("is not there while nothing waits for this person", async () => {
    const kim = await teammate(); const h = await kim.share("k1", { title: "Only news", summary: ["All fine."], questions: [], tasks: [] });
    await show(scopeOf("Sam"));
    expect(stillOpen()).toBeNull(); expect(root.querySelector("[data-finished]")).toBeNull();
    await act(async () => { await kim.stop(h); await kim.share("k2", { ...CONTENT, questions: [] }); }); await settled();
    expect(stillOpen()).toBeNull(); expect(handoffs().textContent).toContain("1 open task");
    // The last line goes with a teammate's press, and the keyboard that was on it is not lost.
    await act(async () => { await kim.share("k3", { ...CONTENT, title: "One more", questions: [], tasks: [{ id: "t9", text: "Call the vendor" }] }); }); await settled();
    must(button("Call the vendor")).focus();
    await act(async () => { await kim.take(must(kim.list().find((x) => x.title === "One more")).key, "t9"); }); await settled();
    expect(stillOpen()).toBeNull(); expect(document.activeElement?.id).toBe("ho-home-title");
  });

  it("shows a few open lines at a time", async () => {
    const kim = await teammate(); await kim.share("k1", { ...CONTENT, tasks: Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, text: `Step ${i}` })) });
    await show(scopeOf("Sam"));
    expect(points()).toHaveLength(5);
    must(button("Step 1")).focus();
    await act(async () => { await kim.take(kim.list()[0].key, "t1"); }); await settled();
    expect(document.activeElement?.textContent).toContain("Step 2"); // the keyboard is not lost with the line a teammate took
    await act(async () => { await kim.letGo(kim.list()[0].key, "t1"); }); await settled();
    await press("Show 4 more that are still open"); expect(points()).toHaveLength(9);
    await press("Show fewer that are still open"); expect(points()).toHaveLength(5);
  });

  it("shows a viewer everything and offers them nothing to press that would fail", async () => {
    const kim = await teammate(); await kim.share("k1", CONTENT);
    await show(scopeOf("Lee", "viewer"));
    expect(stillOpen()).toBeNull(); // nothing of it is theirs to do
    const home = must(root.querySelector(".ho-home")), card = must(root.querySelector(".vcard:not(.ho-list)"));
    expect(home.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await press("Friday notes");
    expect(said()).toContain("You can read these handoffs.");
    expect([...root.querySelectorAll(".ho-page button")].map((b) => b.textContent)).toEqual(["All handoffs"]);
    await press("All handoffs");
    await write(must(root.querySelector("textarea")), TEXT); await press("Make a draft");
    expect(said()).not.toContain("Everyone in Design");
  });

  it("draws hostile text as text, and long lists a few at a time", async () => {
    const kim = await teammate();
    net.write("usr_kim", "h~usr_kim~bad", { v: 1, by: "<b>Kim</b>", title: "<img src=x onerror=alert(1)>", summary: ["<script>1</script>"], questions: "no", tasks: null });
    net.write("usr_kim", "h~usr_sam~fake", { v: 1, by: "Sam", title: "Not from Sam" });
    for (let i = 0; i < 6; i++) await kim.share(`k${i}`, { ...CONTENT, title: `Day ${i}` });
    await show(scopeOf("Sam"));
    expect(handoffs().querySelectorAll("li")).toHaveLength(5);
    await press("Show 2 more handoffs");
    expect(handoffs().querySelectorAll("li")).toHaveLength(7);
    expect(said()).not.toContain("Not from Sam");
    await press("<img src=x");
    expect(root.querySelector(".ho-card img, .ho-card script")).toBeNull();
    expect(must(root.querySelector(".ho-lines")).textContent).toBe("<script>1</script>");
  });

  it("a room that does not open leaves the debrief working, and can be tried again", async () => {
    const c = net.collab(scopeOf("Sam")); let broken = true;
    frame.collab = { ...c, room: (...a: Parameters<typeof c.room>) => (broken ? Promise.reject(new Error("no")) : c.room(...a)) };
    await act(() => render(<App />, root)); await settled();
    expect(said()).toContain("could not be opened. You can still make a draft.");
    broken = false; await press("Try again");
    expect(said()).toContain("No handoffs yet.");
  });
});
