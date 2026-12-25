// @vitest-environment happy-dom
// Three people in one project, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { KEY, ROOM as DAYS, type DaysValue } from "../src/checkinDays";
import { REMIND, reminderId } from "../src/dayReminder";
import { key } from "../src/service";
import { askId } from "../src/askHelp";
import { clearedId, helpId, type RoomValue, ROOM as WAY, wayKey, type WayValue } from "../src/openBlockers";
import { KEY as ASKED, ROOM as ASKS, type QuestionsValue } from "../src/questions";
import { ROOM, saidKey, type SignValue } from "../src/signoffs";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard";
type Page = { root: HTMLElement; opened: unknown[]; leave(): Promise<void>; button(name: string | RegExp, scope?: ParentNode): HTMLButtonElement | undefined; press(name: string | RegExp): Promise<void>; says(text: string): Promise<unknown> };
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini): Promise<Page> {
  vi.resetModules();
  const opened: unknown[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? (o: unknown) => { opened.push(o); } : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini: seen }));
  const [{ render, h }, { act: acting }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await acting(async () => { render(h(App, {}), root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: string | RegExp, scope: ParentNode = root) => [...scope.querySelectorAll("button")].find(b => typeof want === "string" ? name(b) === want : want.test(name(b)));
  const page: Page = {
    root, opened, button,
    leave: async () => { await acting(async () => { render(null, root); }); root.remove(); },
    press: async want => { const b = await until(`button ${want}`, () => button(want)); await acting(async () => { b.click(); }); },
    says: text => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}
const write = async (page: Page, text: string) => {
  const box = await until("the reply box", () => page.root.querySelector<HTMLTextAreaElement>(".talk-box textarea"));
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await until("Send reply", () => page.button("Send reply")?.disabled === false);
};

it.skipIf(!process.env.MINI_E2E_BINARY)("a reply and a blocker’s task reach the others, a viewer only reads, and two presses make one task", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Vendor access", syncProjectHealth: false });
    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Waiting on API keys\n- Legal review", syncProjectHealth: false });
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];
    await pb.says("Waiting on API keys");
    await until("Reply for Ben", () => pb.button("Reply to Asha"));
    await pv.says("Waiting on API keys");

    await pb.press("Reply to Asha");
    await write(pb, "I can ask Dana today");
    await pb.press("Send reply");
    // Asha sees it arrive, marked in words, and it is no longer new once she has opened it.
    await pa.says("1 reply, 1 new");
    await pa.press("1 reply, 1 new");
    await pa.says("I can ask Dana today");
    expect(pa.root.querySelector(".talk-by strong")?.textContent).toBe("Ben");
    await until("read", () => pa.button("1 reply"));
    expect(pa.button("Delete your reply")).toBeUndefined();
    await pv.press(/^1 reply/);
    await pv.says("view only");
    expect(pv.button("Reply to Asha")).toBeUndefined();
    expect(pv.button("Make a task")).toBeUndefined();

    // Ben takes it back and puts it back again; it keeps its time.
    await pb.press("Delete your reply");
    await until("gone for Asha", () => !pa.root.textContent?.includes("I can ask Dana today"));
    await pb.press("Undo");
    await pa.says("I can ask Dana today");

    // Asha picks one of the two blockers, and everyone gets the link to its task.
    await pa.press("Make a task");
    const item = await until("the blocker", () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(m => m.textContent?.includes("API keys")));
    await act(async () => { item.click(); });
    for (const p of [pa, pb, pv]) await p.says("Task: Waiting on API keys");
    const board = await a.portal.request<{ tasks: { id: string; title: string; notes?: string }[] }>(asha.account, "GET", `projects/${t.project}/board`);
    const made = board.tasks.filter(x => x.title === "Waiting on API keys");
    expect(made).toHaveLength(1);
    await pv.press("Task: Waiting on API keys");
    expect(pv.opened).toEqual([{ app: BOARD, view: "main", params: { task: made[0]?.id } }]);

    // The other blocker is already a task: it is linked and not made again.
    await b.portal.request(ben.account, "POST", `projects/${t.project}/tasks`, { title: "Legal review" });
    await pb.press(/^Make a task from “Legal review”/);
    await pa.says("Task: Legal review");
    const after = await a.portal.request<{ tasks: { title: string }[] }>(asha.account, "GET", `projects/${t.project}/board`);
    expect(after.tasks.map(x => x.title).sort()).toEqual(["Legal review", "Waiting on API keys"]);

    // Asha and Ben press for the same blocker in the same moment: one task, and both see it.
    const name = /^Make a task from “Vendor access”/;
    const both = [await until("Asha’s button", () => pa.button(name)), await until("Ben’s button", () => pb.button(name))];
    for (const x of both) x.click();
    for (const p of [pa, pb, pv]) await p.says("Task: Vendor access");
    await new Promise(r => setTimeout(r, 1500));
    const raced = await a.portal.request<{ tasks: { title: string }[] }>(asha.account, "GET", `projects/${t.project}/board`);
    expect(raced.tasks.filter(x => x.title === "Vendor access")).toHaveLength(1);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a release checklist is one list for everyone: adding and signing at once lose nothing, and only the signer takes it back", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const { milestone }: { milestone: { id: string } } = await t.admin("POST", `/projects/${t.project}/milestones`, { title: "Beta" });
    const { board } = await a.portal.request<{ board: { columns: { id: string }[] } }>(asha.account, "GET", `projects/${t.project}/board`);
    await t.admin("POST", `/projects/${t.project}/tasks`, { title: "Ship it", milestoneId: milestone.id, column: board.columns.at(-1)?.id });
    // What Asha had ticked for herself before is hers until she shares it.
    const own = key(asha.context, `signoffs:${milestone.id}`);
    await a.cap("storage.kv", "set", { key: own, value: [{ id: "x", title: "Security review", reviewedAt: 5, reviewer: "Asha" }] });

    const pages3 = [await pageOf(a), await pageOf(b), await pageOf(v)] as const, [pa, pb, pv] = pages3;
    for (const p of pages3) { const tab = await until("Milestones", () => [...p.root.querySelectorAll<HTMLElement>(".viewbar [role=radio], .viewbar button, .viewbar [role=tab]")].find(x => x.textContent?.trim() === "Milestones")); await act(async () => { tab.click(); }); }
    await pa.says("Nothing to sign yet. Add what has to be checked");
    await pa.says("kept only on this computer: “Security review”");
    await pv.says("Your access to this project is view only");
    expect(pb.root.textContent).not.toContain("Security review");

    // Both add a line in the same moment: both lines are there for all three.
    const add = async (p: Page, title: string) => {
      const field = await until("the field", () => p.root.querySelector<HTMLInputElement>('input[placeholder="Checked on a phone"]'));
      await act(async () => { field.value = title; field.dispatchEvent(new Event("input", { bubbles: true })); });
      return until("Add", () => { const x = p.button("Add to the checklist"); return x && !x.disabled ? x : undefined; });
    };
    const both = [await add(pa, "QA pass"), await add(pb, "Docs")];
    for (const x of both) x.click();
    for (const p of pages3) for (const title of ["QA pass", "Docs"]) await until(title, () => [...p.root.querySelectorAll(".sign-title")].some(x => x.textContent === title));

    // Both sign the same line in the same moment: two sign-offs, each with its own name.
    const line = (p: Page, title: string) => [...p.root.querySelectorAll<HTMLElement>(".sign-line")].find(l => l.querySelector(".sign-title")?.textContent === title);
    const sign = [await until("Asha’s button", () => pa.button("Sign off “QA pass”")), await until("Ben’s button", () => pb.button("Sign off “QA pass”"))];
    for (const x of sign) x.click();
    await until("both names for Vic", () => /Asha signed/.test(line(pv, "QA pass")?.textContent ?? "") && /Ben signed/.test(line(pv, "QA pass")?.textContent ?? ""));
    expect(line(pv, "QA pass")?.querySelector("button")).toBeNull();
    for (const p of pages3) { await p.says("1 / 2 lines signed"); await p.says("Not ready"); }
    await pb.press("Sign off “Docs”");
    for (const p of pages3) await p.says("Ready for release");
    expect((await asha.action("checkin.widget.latest.v1")).items.at(-1)).toMatchObject({ title: "Beta", subtitle: "Ready when you last looked" });

    // Ben takes back his own; Asha's stays, so the line is still signed. Then the words change and hers no longer counts.
    await pb.press("Take back your word on “QA pass”");
    await until("only Asha", () => !/Ben signed/.test(line(pa, "QA pass")?.textContent ?? "") && /You signed/.test(line(pa, "QA pass")?.textContent ?? ""));
    await pb.press("More for “QA pass”");
    const rename = await until("the menu", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent === "Change the words"));
    await act(async () => { rename.click(); });
    const box = await until("the words", () => pb.root.querySelector<HTMLInputElement>(".sign-write input"));
    await act(async () => { box.value = "QA and load test"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await pb.press("Save");
    await pa.says("You signed when it read “QA pass”");
    await pv.says("Asha signed when it read “QA pass”");
    for (const p of pages3) await p.says("Not ready");

    // Asha shares what she had kept: the words go, her tick does not.
    await pa.press("Share it with the project");
    await pb.says("Security review");
    expect(line(pb, "Security review")?.textContent).toContain("Waiting for a sign-off");
    // Nobody signs off in someone else's name: the Portal refuses it.
    const room = await b.collab.room<SignValue>(ROOM, { scope: "team" });
    const docs = await until("the line", () => room.entries().find(e => e.value.kind === "line" && e.value.title === "Security review"));
    await expect(room.update(saidKey(docs.id, asha.id), { kind: "said", on: milestone.id, line: docs.id, words: "Security review", name: "Asha", say: "signed" })).rejects.toThrow("not_yours");
    await room.remove((await until("Docs", () => room.entries().find(e => e.value.kind === "line" && e.value.title === "Docs"))).id);
    await until("the later change", () => !line(pv, "Docs"));
    expect(line(pv, "Security review")?.textContent).not.toContain("signed");
    room.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a team goes round its check-ins: the others join by choice, follow, take over, and it ends for everyone", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, c, v] = await Promise.all(t.people.map(p => p.mini(APP))) as [Mini, Mini, Mini, Mini];
    const post = (mini: Mini, name: string, done: string, blockers: string) => mini.portal.request(t.of(name).account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: `## Completed\n- ${done}\n\n## Up next\nNone\n\n## Blockers\n${blockers}`, syncProjectHealth: false });
    await post(a, "Asha", "Login page", "- Waiting on API keys");
    await post(c, "Cara", "Pricing copy", "None");
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];
    const view = (p: Page) => p.root.querySelector<HTMLElement>(".round");
    const name = (p: Page) => view(p)?.querySelector(".round-name")?.textContent ?? "";
    const at = (p: Page) => view(p)?.querySelector(".round-where")?.textContent ?? "";
    const shows = (p: Page, who: string, where: string) => until(`${who}, ${where}`, () => name(p).startsWith(who) && at(p) === where).catch(e => { throw new Error(`${e.message}\n${view(p)?.textContent}`); });

    await pb.says("Login page");
    const words = await until("Ben’s form", () => pb.root.querySelector<HTMLTextAreaElement>(".composer textarea"));
    await act(async () => { words.value = "Search is faster"; words.dispatchEvent(new Event("input", { bubbles: true })); });
    await pa.press("Go round together");
    await shows(pa, "Asha", "1 of 2");
    for (const p of [pb, pv]) { await p.says("Asha is going round the check-ins."); expect(view(p)).toBeNull(); expect(p.button("Go round together")).toBeUndefined(); }

    // Ben joins and gets a turn, though he has not checked in. Vic only follows.
    await pb.press("Join the round");
    await pv.press("Join the round");
    for (const p of [pa, pb, pv]) await shows(p, "Asha", "1 of 3");
    await pa.says("You are leading. Ben and Vic are here");
    await pb.says("Asha is leading. Vic is here");
    expect(pb.button("Next")).toBeUndefined();
    expect(pv.button("Lead from here")).toBeUndefined();

    // Two presses in one moment are one step.
    const next = await until("Next", () => pa.button("Next"));
    next.click(); next.click();
    for (const p of [pa, pb, pv]) await shows(p, "Cara", "2 of 3");
    await pb.says("Pricing copy");
    await pb.press("Lead from here");
    await pa.says("Ben is leading");
    expect(pa.button("Next")).toBeUndefined();
    // Ben goes on while Asha takes the lead back: one of the two is first, and nobody is skipped.
    const both = [await until("Next", () => pb.button("Next")), await until("Lead", () => pa.button("Lead from here"))];
    for (const x of both) x.click();
    await new Promise(r => setTimeout(r, 1000));
    await until("one leader", () => [pa, pb].filter(p => p.button("Back")).length === 1 && at(pa) === at(pb));
    if (pa.button("Back")) await pb.press("Lead from here");
    await pa.says("Ben is leading");
    if (at(pb) === "2 of 3") await pb.press("Next");
    for (const p of [pa, pb, pv]) await shows(p, "Ben", "3 of 3");

    // His turn: he alone may write it now, with what he had begun, and the others see it come.
    await pa.says("Ben has not checked in yet.");
    expect(pa.button("Write it now")).toBeUndefined();
    await pb.press("Write it now");
    await pb.says("You are still in the round.");
    expect(pb.root.querySelector<HTMLTextAreaElement>(".composer textarea")?.value).toBe("Search is faster");
    await pb.press("Post check-in");
    await until("Ben’s words for Asha", () => view(pa)?.textContent?.includes("Search is faster"));
    expect(at(pa)).toBe("3 of 3");
    await pb.press("Back to the round");
    await shows(pb, "Ben", "3 of 3");

    await pb.press("Back");
    await pb.press("Back");
    await shows(pa, "Asha", "1 of 3");
    await until("Reply in the round", () => view(pa) && pa.button("Reply to Asha", view(pa) as HTMLElement));
    const reply = await until("Ben’s reply button", () => pb.button("Reply to Asha", view(pb) as HTMLElement));
    await act(async () => { reply.click(); });
    const box = await until("his box", () => view(pb)?.querySelector<HTMLTextAreaElement>(".talk-box textarea"));
    await act(async () => { box.value = "Dana has the keys"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    const send = await until("Send", () => { const x = pb.button("Send reply", view(pb) as HTMLElement); return x && !x.disabled ? x : undefined; });
    await act(async () => { send.click(); });
    await until("the reply for Asha", () => view(pa)?.textContent?.includes("1 reply"));

    await pb.press("End the round");
    for (const p of [pa, pb, pv]) {
      await until("the end", () => name(p) === "The round is over");
      await until("what came up", () => /Asha Waiting on API keys/.test(view(p)?.textContent ?? "") && /Ben to Asha Dana has the keys/.test(view(p)?.textContent ?? ""));
      await p.press("Back to check-ins");
      expect(view(p)).toBeNull();
      expect(p.button("Join the round")).toBeUndefined();
    }
    expect(pv.button("Go round together")).toBeUndefined();

    // The two start in the same moment: one round. It ends with the last who could lead it.
    const start = [await until("Asha’s start", () => pa.button("Go round together")), await until("Ben’s start", () => pb.button("Go round together"))];
    for (const x of start) x.click();
    await until("both in it", () => view(pa)?.textContent?.includes("Ben is") && view(pb)?.textContent?.includes("Asha is")).catch(e => { throw new Error(`${e.message}\nAsha: ${pa.root.textContent}\nBen: ${pb.root.textContent}`); });
    await until("one round", () => [pa, pb].filter(p => p.button("Next")).length === 1 && at(pa) === at(pb) && at(pa) !== "");
    await pv.says("going round the check-ins.");
    await pa.press("Leave");
    await until("Ben alone", () => /^(You are leading|Asha is away)$/.test(view(pb)?.querySelector(".round-top .muted")?.textContent ?? ""));
    await pa.says("Ben is going round the check-ins.");
    await pb.press("Leave");
    for (const p of [pa, pb, pv]) await until("no round", () => !p.root.querySelector(".round-line"));
    await until("it can start again", () => pa.button("Go round together"));
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("what is in the way is one list for everyone: a teammate says they help, and whoever wrote it clears it", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, c, v] = await Promise.all(t.people.map(p => p.mini(APP))) as [Mini, Mini, Mini, Mini];
    const post = (mini: Mini, name: string, blockers: string) => mini.portal.request(t.of(name).account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: `## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\n${blockers}`, syncProjectHealth: false });
    await post(a, "Asha", "- Waiting on API keys");
    await post(a, "Asha", "- waiting on API keys.\n- Legal review");
    await post(c, "Cara", "- No test phone");
    const everyone = [await pageOf(a), await pageOf(b), await pageOf(c), await pageOf(v)] as const, [pa, pb, pc, pv] = everyone;
    const lines = (p: Page) => [...p.root.querySelectorAll<HTMLElement>(".way-row")];
    const line = (p: Page, words: string) => lines(p).find(r => r.querySelector("[dir=auto]")?.textContent?.toLowerCase().includes(words));
    const shows = (p: Page, words: string, text: string) => until(`${words}: ${text}`, () => line(p, words)?.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${p.root.querySelector(".way")?.textContent}`); });
    // Written twice, listed once. Each has one thing to press: their own to clear, the others' to help with.
    for (const p of everyone) await until("three lines", () => lines(p).length === 3);
    await shows(pa, "api keys", "You");
    expect([line(pa, "api keys"), line(pb, "api keys"), line(pv, "api keys")].map(r => r?.querySelector(".way-act")?.textContent)).toEqual(["Mark cleared", "I can help", undefined]);

    // Ben and Cara press in the same moment, and both are on it. Ben takes his back with the next press, before anyone has answered.
    const name = "I can help with “waiting on API keys.”", both = [await until("Ben’s button", () => pb.button(name)), await until("Cara’s button", () => pc.button(name))];
    for (const x of both) x.click();
    for (const p of [pa, pv]) await until("both names", () => /(Ben and Cara|Cara and Ben) are helping/.test(line(p, "api keys")?.textContent ?? ""));
    await shows(pb, "api keys", "You and Cara are helping");
    await pb.press("Stop helping with “waiting on API keys.”");
    for (const p of [pa, pv]) await shows(p, "api keys", "· Cara is helping");
    const legal = "I can help with “Legal review”", quick = await until("Ben’s button", () => pb.button(legal));
    await act(async () => { quick.click(); });
    await act(async () => { quick.click(); });
    const ben = await b.collab.room<WayValue>(WAY, { scope: "team" }), asha = t.of("Asha").id;
    await until("nothing of Ben’s", () => !ben.entries().some(e => e.by === t.of("Ben").id));
    for (const p of everyone) await until("nobody on legal", () => !/helping/.test(line(p, "legal")?.textContent ?? ""));

    // Nobody’s page takes it from somebody else that hers is cleared, or that a third person helps.
    await ben.update(clearedId(wayKey(asha, "legal review")), { kind: "cleared", who: asha, words: "legal review", name: "Asha" });
    await expect(ben.update(helpId(wayKey(asha, "legal review"), t.of("Cara").id), { kind: "help", who: asha, words: "legal review", name: "Cara" })).rejects.toThrow("not_yours");
    // Asha clears the other one in one window, and her second window follows. Undo brings it back with who was helping.
    const second = await pageOf(await t.of("Asha").mini(APP));
    await until("her other window", () => lines(second).length === 3);
    await pa.press("Mark cleared: “waiting on API keys.”");
    for (const p of [...everyone, second]) await until("two lines", () => lines(p).length === 2 && !!line(p, "legal"));
    expect(line(pb, "legal")?.textContent).not.toContain("helping");
    await pa.press("Undo");
    for (const p of [...everyone, second]) await shows(p, "api keys", p === pc ? "You are helping" : "Cara is helping");
    await pa.press("Mark cleared: “waiting on API keys.”");
    for (const p of everyone) await until("two lines", () => lines(p).length === 2);

    // Her next check-in is her latest word: the keys are in the way again, with nobody on it yet, and legal is off the list.
    await post(a, "Asha", "- Waiting on API keys");
    const fresh = await pageOf(await t.of("Ben").mini(APP));
    await until("the new list", () => lines(fresh).length === 2);
    expect(line(fresh, "legal")).toBeUndefined();
    expect(line(fresh, "api keys")?.textContent).not.toContain("helping");
    // Clearing it once more, over the first time, holds as well.
    const later = await pageOf(await t.of("Asha").mini(APP));
    await later.press("Mark cleared: “Waiting on API keys”");
    await until("one line", () => lines(fresh).length === 1 && lines(later).length === 1);
    ben.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

/** The view switch, and the days line's own words. */
const viewOf = async (p: Page, name: string) => { const tab = await until(name, () => [...p.root.querySelectorAll<HTMLElement>(".viewbar [role=radio], .viewbar button, .viewbar [role=tab]")].find(x => x.textContent?.trim() === name)); await act(async () => { tab.click(); }); };
const daysOf = (p: Page) => p.root.querySelector(".days .who-line")?.textContent ?? "";

it.skipIf(!process.env.MINI_E2E_BINARY)("check-in days are one agreement for everyone, each says their own part, and only the person’s own timer reminds them", async () => {
  const PLATFORM = "dev.mini.platform";
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, PLATFORM], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    // The person who set the Portal up has checked in, so they are counted.
    await t.admin("POST", `/projects/${t.project}/updates`, { health: "on_track", body: "## Completed\n- Set up\n\n## Up next\nNone\n\n## Blockers\nNone", syncProjectHealth: false });
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];
    await until("both offers", () => pa.button("Set check-in days") && pb.button("Set check-in days"));

    // Asha and Ben agree on something in the same moment: one of the two holds, the other is told.
    const every = (p: Page) => ["Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"].map(d => p.button(d));
    const setTime = async (p: Page, time: string) => { const f = await until("the time", () => p.root.querySelector<HTMLInputElement>('.days-edit input[type="time"]')); await act(async () => { f.value = time; f.dispatchEvent(new Event("input", { bubbles: true })); }); };
    for (const [p, time] of [[pa, "23:58"], [pb, "23:59"]] as const) {
      await p.press("Set check-in days");
      await until("the days", () => p.button("Sunday"));
      for (const d of every(p)) await act(async () => { d?.click(); });
      await setTime(p, time);
    }
    const both = [await until("Asha’s", () => pa.button("Set for everyone")), await until("Ben’s", () => pb.button("Set for everyone"))];
    for (const x of both) x.click();
    await until("one agreement for Vic", () => /^Check-in day, by /.test(daysOf(pv)));
    const loser = await until("who was second", () => [pa, pb].find(p => p.root.textContent?.includes("Someone changed them first")));
    const [first, second] = loser === pb ? ["Asha", "Ben"] : ["Ben", "Asha"];
    await until("said to the other", () => loser.root.querySelector('.days-edit [role="status"]')?.textContent?.startsWith(`${first} changed this while you were choosing.`));
    await act(async () => { loser.button("Cancel")?.click(); });
    await until("who set it", () => pv.root.querySelector(".days")?.textContent?.includes(`${first} set this today`));
    expect(second).toBeTruthy();
    expect(pv.button("Not today")).toBeUndefined();
    expect(pv.button("Change days")).toBeUndefined();

    // Asha checks in, and the others’ open pages say so by themselves.
const form = await until("the form", () => pa.root.querySelector<HTMLTextAreaElement>(".composer textarea"));
    await act(async () => { form.value = "Demo"; form.dispatchEvent(new Event("input", { bubbles: true })); });
    await until("Post check-in", () => pa.button("Post check-in")?.disabled === false);
    await pa.press("Post check-in");
    await until("Asha for herself", () => /You.* have checked in/.test(daysOf(pa))).catch(() => { throw new Error(daysOf(pa)); });
    for (const p of [pb, pv]) await until("Asha for the others", () => /Asha/.test(daysOf(p))).catch(() => { throw new Error(daysOf(p)); });

    // Ben turns his own reminder on: only his Mini has it, and nobody is told.
    const box = await until("Ben’s reminder", () => pb.root.querySelector<HTMLInputElement>('.days input[type="checkbox"]'));
    await act(async () => { box.click(); });
    const id = reminderId(ben.context as never, ben.id), timers = async (m: Mini) => (await m.cap("schedule", "list", {}) as { schedules: { id: string; action: string; nextAt?: number }[] }).schedules;
    await until("his timer", async () => (await timers(b)).some(s => s.id === id && s.action === REMIND));
    expect((await timers(a)).filter(s => s.action === REMIND)).toEqual([]);
    const room = await a.collab.room<DaysValue>(DAYS);
    await until("the room", () => room.get(KEY));
    expect(JSON.stringify(room.entries())).not.toMatch(/remind/i);
    // It rings when its time comes and at no other: run now, by the host as itself, it has nothing to say, and stays on.
    const mins = new Date().getHours() * 60 + new Date().getMinutes();
    if (mins > 5 && mins < 23 * 60) {
      const ran = await b.cap("schedule", "run", { id, wait: true });
      expect(JSON.stringify(ran)).not.toMatch(/failed|denied|error"/);
      expect(await timers(b)).toHaveLength(1);
      const log = async () => JSON.stringify(await ben.call("GET", "/activity?limit=50").catch(() => ben.call("GET", "/activity")));
      expect(await log()).not.toContain("platform.notify.v1");
      // The days are moved to twenty minutes from now: his timer follows, and the same run shows him the line, once.
      const soon = new Date(Date.now() + 20 * 60_000), time = `${String(soon.getHours()).padStart(2, "0")}:${String(soon.getMinutes()).padStart(2, "0")}`;
      const was = await until("his timer’s time", async () => (await timers(b))[0]?.nextAt);
      const plan = room.get(KEY);
      if (plan?.value.kind === "days") await room.update(KEY, { ...plan.value, time }, { ifSeq: plan.seq });
      await until("moved", async () => { const n = (await timers(b))[0]?.nextAt; return n && n !== was; });
      const said = await b.cap("schedule", "run", { id, wait: true });
      expect(JSON.stringify(said)).not.toMatch(/failed|denied/);
      await until("the notification", async () => (await log()).includes("platform.notify.v1"));
    }

    // Ben is away today: the others see it, he is no longer waited for, and he takes it back.
    await pb.press("Not today");
    await until("Ben’s own line", () => daysOf(pb).startsWith("Not today for you."));
    for (const p of [pa, pv]) await until("Not today", () => [...p.root.querySelectorAll(".days .who-lists > div")].some(d => d.textContent === "Not todayBen"));
    await pb.press("Count me in");
    for (const p of [pa, pv]) await until("back", () => [...p.root.querySelectorAll(".days .who-lists > div")].some(d => /^Not yet.*Ben/.test(d.textContent ?? "")));

    // Asha stops it for everyone and puts it back: his timer goes, and is not turned on again for him.
    await act(async () => { pa.root.querySelector<HTMLElement>(".days .who-line")?.click(); });
    await pa.press("Change days");
    await pa.press("Stop having check-in days");
    await until("gone for Vic", () => !pv.root.querySelector(".days"));
    await until("his timer is gone", async () => !(await timers(b)).some(s => s.id === id));
    await pa.press("Undo");
    await until("back for Vic", () => /^Check-in day/.test(daysOf(pv)));
    expect((await timers(b)).some(s => s.id === id)).toBe(false);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a release on one person’s screen opens on a teammate’s by its key, and says so when it is gone", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    for (const title of ["Alpha", "Beta"]) await t.admin("POST", `/projects/${t.project}/milestones`, { title });
    const spy = (m: Mini) => { const shown: ({ key: string; title: string } | null)[] = [], to: { open?: (key: string) => void } = {}; Object.defineProperty(m, "shared", { value: { show: (i: { key: string; title: string } | null) => { shown.push(i); }, onOpen: (cb: (key: string) => void) => { to.open = cb; return () => {}; } } }); return { shown, to }; };
    const sa = spy(a), sb = spy(b), [pa, pb] = [await pageOf(a), await pageOf(b)];
    await viewOf(pa, "Milestones");
    const select = await until("the milestones", () => { const s = pa.root.querySelector<HTMLSelectElement>("select"); return s && s.options.length === 2 ? s : undefined; });
    const other = [...select.options].find(o => o.value !== select.value);
    await act(async () => { select.value = other?.value ?? ""; select.dispatchEvent(new Event("change", { bubbles: true })); });
    const item = await until("named", () => { const i = sa.shown.at(-1); return i?.title === other?.textContent ? i : undefined; });
    expect(item.key).toBe(`release:${other?.value}`);
    // Ben has his check-ins open. The key brings him to the same release.
    await until("Ben listens", () => sb.to.open);
    expect(sb.shown.filter(Boolean)).toEqual([]);
    await act(async () => { sb.to.open?.(item.key); });
    await until("the same release", () => pb.root.querySelector<HTMLSelectElement>("select")?.value === other?.value);
    await until("named for Ben too", () => sb.shown.at(-1)?.key === item.key);
    await act(async () => { sb.to.open?.("release:gone"); });
    await pb.says("That release is not among this project’s open milestones any more.");
    expect(pb.root.querySelector<HTMLSelectElement>("select")?.value).toBe(other?.value);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a team’s own questions are one list for everyone, and what somebody is answering outlives a change of them", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map(n => t.of(n).mini(APP))) as [Mini, Mini, Mini];
    // The offer comes once somebody has checked in.
    await t.admin("POST", `/projects/${t.project}/updates`, { health: "on_track", body: "## Completed\n- Set up\n\n## Up next\nNone\n\n## Blockers\nNone", syncProjectHealth: false });
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];
    const put = (el: HTMLInputElement | HTMLTextAreaElement, text: string) => act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
    const rows = (p: Page) => [...p.root.querySelectorAll<HTMLInputElement>(".asks-edit input")];
    const asked = (p: Page) => [...p.root.querySelectorAll(".asked-field label")].map(l => l.textContent);
    const answer = (p: Page, words: string) => [...p.root.querySelectorAll(".asked-field")].find(f => f.querySelector("label")?.textContent === words)?.querySelector("textarea");
    const lineOf = (p: Page) => p.root.querySelector(".asks .who-line")?.textContent ?? "";
    const learn = "What did you learn?", help = "Who helped you?", surprise = "What surprised you?";

    // Both write the first question in the same moment. One is kept; the other sees both together, and nothing is lost.
    for (const [p, words] of [[pa, learn], [pb, help]] as const) {
      await p.press("Add your team’s own questions");
      await put(await until("a question", () => rows(p)[0]), words);
    }
    const both = [await until("Asha’s", () => pa.button("Ask everyone")), await until("Ben’s", () => pb.button("Ask everyone"))];
    for (const x of both) x.click();
    await until("one list for Vic", () => /^Launch also asks 1 question$/.test(lineOf(pv)));
    const second = await until("who was second", () => [pa, pb].find(p => p.root.querySelector(".asks-together")));
    const [first, kept, mine] = second === pb ? ["Asha", learn, help] : ["Ben", help, learn];
    expect(second.root.querySelector(".asks-together")?.textContent).toBe(`${first} changed the questions first. It is “${kept}” now. Yours are put together with that below. Nothing is saved yet: look it over, then save.`);
    expect(rows(second).map(r => r.value)).toEqual([kept, mine]);
    await second.press("Save for everyone");
    for (const p of [pa, pb]) await until("both questions in the form", () => asked(p).join() === [kept, mine].join());
    await until("two for Vic", () => /2 questions$/.test(lineOf(pv)));
    expect(asked(pv)).toEqual([]);
    expect(pv.button("Change questions")).toBeUndefined();

    // Ben is answering both while Asha rewords one and takes the other out.
    await put(await until("Ben’s first box", () => answer(pb, learn)), "Ask for the keys early");
    await put(await until("Ben’s second box", () => answer(pb, help)), "Asha\n## and Cara");
    if (!pa.button("Change questions")) await act(async () => { pa.root.querySelector<HTMLElement>(".asks .who-line")?.click(); });
    await pa.press("Change questions");
    await until("her rows", () => rows(pa).length === 2);
    await pa.press(`Take out “${help}”`);
    await put(await until("the row left", () => rows(pa)[0]), surprise);
    await pa.press("Save for everyone");
    await pb.says(`Your team now asks “${surprise}”.`);
    await pb.says("Your team does not ask this any more.");
    expect([answer(pb, learn)?.value, answer(pb, help)?.value]).toEqual(["Ask for the keys early", "Asha\n## and Cara"]);
    await until("Post check-in", () => pb.button("Post check-in")?.disabled === false);
    await pb.press("Post check-in");

    await pb.says("Check-in posted.");

    // It is posted under the words he answered, and the Portal holds ordinary text. Vic opens Check-ins again and reads it.
    await pv.leave();
    const again = await pageOf(v);
    await again.says("Ask for the keys early");
    const { updates } = await v.portal.request<{ updates: { body: string }[] }>(t.of("Vic").account, "GET", `projects/${t.project}/updates`);
    // The one the team still asks comes first, whoever wrote theirs first at the start.
    const body = updates.map(u => u.body).find(text => text.includes("keys early"));
    expect(body).toBe(`# Check-in\n\n## Completed\nNone\n\n## Up next\nNone\n\n## Blockers\nNone\n\n## ${learn}\nAsk for the keys early\n\n## ${help}\nAsha\n\\## and Cara`);
    await until("the new question alone for Ben", () => asked(pb).join() === surprise);
    expect(answer(pb, surprise)?.value).toBe("");

    // The answer is found under the question as it reads now, by the viewer too, who sees who changed it.
    await until("one question for Vic", () => /1 question$/.test(lineOf(again)));
    await act(async () => { again.root.querySelector<HTMLElement>(".asks .who-line")?.click(); });
    await until("who changed it", () => again.root.querySelector(".asks")?.textContent?.includes("Asha changed this last, today."));
    await again.press(`Read 1 answer to “${surprise}”`);
    const page = await until("the answers", () => document.querySelector('[role="dialog"] .given li'));
    expect(page.textContent).toBe(`Ask for the keys earlyBen, today, when it read “${learn}”`);

    // The room holds that one list, and Portal refuses a viewer’s write to it.
    const room = await v.collab.room<QuestionsValue>(ASKS), entry = await until("the room", () => room.get(ASKED));
    expect(entry.value.list).toEqual([{ id: expect.any(String), words: surprise, was: [learn] }]);
    await expect(room.update(ASKED, { ...entry.value, list: [] }, { ifSeq: entry.seq })).rejects.toThrow();
    expect(room.get(ASKED)?.value.list).toHaveLength(1);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a teammate is asked about a blocker while it is written or later, answers with one press, and whoever asked sees it at once", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, c, v] = await Promise.all(t.people.map(p => p.mini(APP))) as [Mini, Mini, Mini, Mini];
    const [pa, pb, pc, pv] = [await pageOf(a), await pageOf(b), await pageOf(c), await pageOf(v)];
    const asked = (p: Page) => p.root.querySelector(".needs")?.textContent ?? "";
    const row = (p: Page, words: string) => [...p.root.querySelectorAll(".way .way-row:not(.need-row)")].find(r => r.textContent?.includes(words))?.textContent ?? "";
    const see = (what: string, p: Page, holds: () => boolean) => until(what, holds).catch(e => { throw new Error(`${e.message}\n${p.root.textContent}`); });
    const blockers = await until("Asha’s form", () => [...pa.root.querySelectorAll<HTMLTextAreaElement>(".composer textarea")][2]);
    const type = (text: string) => act(async () => { blockers.value = text; blockers.dispatchEvent(new Event("input", { bubbles: true })); });
    const pick = async (p: Page, name: string, at: string) => { const x = await until(name, () => [...p.root.querySelectorAll<HTMLButtonElement>(`${at} .pick button`)].find(y => y.textContent === name)); await act(async () => { x.click(); }); };

    // Asha asks Ben while she writes. He is told of nothing until she posts, and then without a reload of his page.
    await type("- API keys");
    await pa.press("Ask a teammate about this");
    await until("the names", () => pa.root.querySelector(".ask-for .pick button"));
    expect([...pa.root.querySelectorAll(".ask-for .pick button")].map(x => x.textContent)).not.toContain("Asha");
    await pick(pa, "Ben", ".ask-for");
    expect(asked(pb)).toBe("");
    await pa.press("Post check-in");
    await see("the ask at Ben’s", pb, () => asked(pb).includes("Asha needs you: API keys"));
    await see("the row at Cara’s", pc, () => row(pc, "API keys").includes("Asked Ben, no answer yet"));
    expect(asked(pc)).toBe("");
    // The widget goes by the copy that Ben's own device keeps of the room.
    await until("the widget", async () => (await t.of("Ben").action("checkin.widget.latest.v1")).items[0]?.title === "Asha needs you");
    expect((await t.of("Cara").action("checkin.widget.latest.v1")).glance.text).not.toContain("need");

    // "Not me", and who may know: Asha sees it at once and asks that person with one press.
    await pb.press("Not me: “API keys”");
    await see("not Ben", pa, () => row(pa, "API keys").includes("Ben is not the right person"));
    await pb.press("Say who can help");
    await pick(pb, "Cara", ".needs");
    await see("Cara suggested", pa, () => row(pa, "API keys").includes("Ben is not the right person and suggests Cara"));
    await pa.press("Ask Cara about “API keys”");
    await see("the ask at Cara’s", pc, () => asked(pc).includes("Asha needs you: API keys"));
    await see("the viewer", pv, () => row(pv, "API keys").includes("Asked Cara, no answer yet"));
    expect(pv.button(/^(On it|Not me|Ask (?!for access)|Stop asking)/)).toBeUndefined();

    // A few words, then on it. The words stay.
    await pc.press("Answer in a few words: “API keys”");
    const words = await until("Cara’s box", () => pc.root.querySelector<HTMLInputElement>(".need-box input"));
    await act(async () => { words.value = "Dana has them"; words.dispatchEvent(new Event("input", { bubbles: true })); });
    await until("Send", () => pc.button("Send")?.disabled === false);
    await pc.press("Send");
    await see("Cara’s words", pa, () => row(pa, "API keys").includes("Cara: “Dana has them”"));
    await pc.press("I can help with “API keys”");
    for (const p of [pa, pb, pv]) await see("Cara helps", p, () => /Cara is helping/.test(row(p, "API keys")) && row(p, "API keys").includes("Dana has them"));

    // Nobody can ask or answer in somebody else's name: the Portal says who wrote an entry.
    const room = await b.collab.room<RoomValue>(WAY, { scope: "team" });
    const { id: who } = t.of("Asha"), key = wayKey(who, "api keys");
    await room.update(askId(key, t.of("Vic").id), { kind: "ask", who, words: "api keys", name: "Asha", to: t.of("Vic").id, toName: "Vic", on: "x" });
    await new Promise(r => setTimeout(r, 500));
    expect(asked(pv)).toBe("");
    room.close();

    // In her next check-in Asha sees what came of it. One that does not list the blocker ends it for everyone.
    await type("");
    const done = await until("Completed", () => pa.root.querySelector<HTMLTextAreaElement>(".composer textarea"));
    await act(async () => { done.value = "Keys are in"; done.dispatchEvent(new Event("input", { bubbles: true })); });
    await see("what came of it", pa, () => !!pa.root.querySelector(".ask-for")?.textContent?.includes("“API keys”: Cara is helping."));
    await pa.press("Post check-in");
    await see("off Asha’s list", pa, () => !row(pa, "API keys"));
    const own = await a.collab.room<RoomValue>(WAY, { scope: "team" });
    await until("her asks are gone", () => !own.entries().some(e => e.value.kind === "ask" && e.by === who));
    own.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("whoever comes back is told what came since, and a week summed up reaches the others without counting as a check-in", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(t.people.map(p => p.mini(APP))) as [Mini, Mini, Mini];
    const post = (mini: Mini, name: string, done: string, blockers: string) => mini.portal.request(t.of(name).account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: `## Completed\n- ${done}\n\n## Up next\nNone\n\n## Blockers\n${blockers}`, syncProjectHealth: false });
    const line = (p: Page) => p.root.querySelector(".since-line [role=status]")?.textContent ?? "";
    await post(b, "Ben", "Set up", "- Legal review");
    // The first visit says nothing, and is remembered for Asha alone.
    const first = await pageOf(a);
    await first.says("Set up");
    const kept = async (m: Mini, who: string) => (await m.kv.list(key(m.context as never, "last-look:"))).some(k => k.endsWith(t.of(who).id.split("/").pop() ?? ""));
    await until("remembered", () => kept(a, "Asha"));
    expect(line(first)).toBe("");
    await first.leave();
    const ben = await pageOf(b);
    await ben.press("Mark cleared: “Legal review”");
    await until("cleared", () => ben.button("Undo"));
    await post(b, "Ben", "Search", "- API keys");
    await post(a, "Asha", "Plan", "None");

    const back = await pageOf(await t.of("Asha").mini(APP));
    await until("what came", () => /: Ben checked in, 1 thing is in the way, 1 was cleared\.$/.test(line(back))).catch(e => { throw new Error(`${e.message}\n${line(back)}`); });
    expect([...back.root.querySelectorAll(".entry")].filter(e => e.querySelector(".since-new")).map(e => e.textContent?.includes("Search"))).toEqual([true]);
    await back.press("Show me");
    await back.says("1 of 2");
    await back.press("Next");
    await until("the cleared one", () => back.root.querySelector(".since-stop")?.textContent?.includes("cleared “Legal review”"));
    await back.press("Done");
    await until("kept", async () => { await back.leave(); return true; });
    const third = await pageOf(await t.of("Asha").mini(APP));
    await third.says("Search");
    await new Promise(r => setTimeout(r, 1500));
    expect(line(third)).toBe("");

    // Asha posts the week. Everyone reads it, and nobody is called checked in by it. Vic may only copy.
    await third.press("Sum up this week");
    const box = await until("the text", () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea'));
    expect(box.value).toContain("Completed\n- Plan (Asha)\n- Search (Ben)\n- Set up (Ben)");
    expect(box.value).toContain("In the way\n- API keys (Ben)");
    expect(box.value).not.toContain("Legal review");
    await act(async () => { box.value = "All good, says Asha"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await third.press("Post as a project update");
    await third.says("Summary posted. Everyone in Launch can read it");
    const vic = await pageOf(v);
    await vic.says("All good, says Asha");
    await vic.press("Sum up this week");
    await vic.says("view only, so you can copy this but not post it");
    expect(vic.button("Post as a project update")).toBeUndefined();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a teammate’s check-in shows on the others’ screens as it is written, and what they were typing stays", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    const pb = await pageOf(b);
    await pb.says("No check-ins yet");
    const box = await until("Completed", () => pb.root.querySelector<HTMLTextAreaElement>(".composer textarea"));
    await act(async () => { box.value = "Half a line"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: "## Completed\n- Sent the invites\n\n## Up next\nNone\n\n## Blockers\nNone", syncProjectHealth: false });
    // Ben presses nothing, and does not leave the page and come back.
    await pb.says("Sent the invites");
    expect(box.isConnected && box.value).toBe("Half a line");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 60_000);
