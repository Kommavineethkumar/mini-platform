// @vitest-environment happy-dom
// A debrief handed to a workspace, for real: Sam and Kim are members, Lee may only look, and each has their own Mini with one Portal
// between them (tools/e2e/two-people.ts). Every press is in Voice's own page. What left Sam's Mini is read from the Portal itself.
// The same three share a word that Voice mishears. Skipped without MINI_E2E_BINARY. Not covered: recording (there is no microphone here, so the debrief is typed) and sharing a debrief to a project in Board.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.voice";
/** The handoff's row: the title Voice gives it, after the initial of who shared it. */
const TITLE = /Debrief \w+ \d/;
const SPOKEN = "We finished the export pipeline. The vendor call was tense and that stays between us. Who owns the rota over the holidays? Should we launch in January? Priya will write the runbook. The admin password is hunter2hunter2.";

/** Voice's own page on this person's `mini`. Every page has its own copy of the app. */
async function openVoice(who: string, mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  // The view that listens is not open here, and nothing below needs it.
  const { emptyVoiceSession } = await import("@mini/sdk/voice-session");
  vi.doMock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: emptyVoiceSession(), status: { state: "up" }, level: { current: 0 }, call: async () => undefined }) }));
  const [{ mountUi }, { createHost }, { readSettings }, { render }] = await Promise.all([import("../src/ui/mount"), import("../src/platform/host"), import("../src/core/settings"), import("preact"), import("../src/ui/Debrief"), import("../src/session/handoffTeam"), import("../src/session/sayTeam")]);
  const settings = { current: readSettings({}) }, root = document.createElement("div");
  document.body.append(root);
  mountUi(root, createHost(mini, () => settings.current), settings);
  const text = () => root.textContent ?? "";
  const buttons = (within: ParentNode = root) => [...within.querySelectorAll<HTMLButtonElement>("button")].filter((b) => !b.disabled);
  const named = (name: string | RegExp, within?: ParentNode) => buttons(within).find((b) => { const n = (b.getAttribute("aria-label") ?? b.textContent ?? "").trim(); return typeof name === "string" ? n.startsWith(name) : name.test(n); });
  const page = {
    root, text, buttons, named,
    says: (want: string, ms?: number) => until(`${who} to read “${want}”`, () => text().includes(want), ms).catch((e) => { throw new Error(`${(e as Error).message}\n${text()}`); }),
    gone: (what: string, ms?: number) => until(`“${what}” to go for ${who}`, () => !text().includes(what), ms),
    press: async (name: string | RegExp, within?: () => ParentNode | null) => { (await until(`${who}'s button “${name}”`, () => named(name, within?.() ?? undefined))).click(); },
    write: async (selector: string, value: string) => { const el = await until(`${who}'s ${selector}`, () => root.querySelector<HTMLTextAreaElement>(selector)); el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); },
    tab: () => until("the debrief tab", () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Debrief"))),
    close: () => { render(null, root); root.remove(); },
  };
  return page;
}
/** Every piece of text in a value, wherever it is. */
const words = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(words) : []);

it.skipIf(!process.env.MINI_E2E_BINARY)("a debrief goes to the workspace as previewed, is answered together, and goes away again", async () => {
  const t = await team({ people: ["Sam", "Kim", { name: "Lee", role: "viewer" }], apps: [APP] });
  const pages: Awaited<ReturnType<typeof openVoice>>[] = [];
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openVoice(who, mini); pages.push(page); return { ...page, mini }; };
    const sam = await open("Sam"), kim = await open("Kim"), lee = await open("Lee");
    /** What the Portal holds of Voice in this workspace, nothing left out. */
    const held = async (): Promise<Record<string, { value?: unknown; by: string }>> => {
      const r = await t.admin("GET", `/orgs/${t.org}/collab/workspace/${t.workspace}/${APP}/handoffs`).catch((e: Error) => { if (/: 404 /.test(e.message)) return {}; throw e; });
      return (r.doc ?? r).entries ?? {};
    };

    // Nothing leaves while Sam opens Voice, types, drafts and reads the preview.
    (await sam.tab()).click();
    await sam.says("No handoffs yet.");
    await sam.write("textarea", SPOKEN);
    await sam.press("Make a draft from this text");
    await sam.says("Everyone in Studio");
    await sam.press("More options");
    (await until("the vendor line", () => [...sam.root.querySelectorAll<HTMLElement>(".excerpt")].find((x) => x.textContent?.includes("tense"))?.querySelector<HTMLElement>("input, [role=checkbox]"))).click();
    await until("it to be left out", () => sam.root.querySelectorAll(".excerpt.removed").length === 2);
    await sam.press("Preview what will be shared");
    await sam.says("Exactly what everyone in Studio will see");
    const preview = (await until("the preview", () => sam.root.querySelector('[aria-label="Preview"]'))).textContent ?? "";
    expect(preview).toContain("The recording is never shared.");
    expect(preview).not.toMatch(/tense|between us|hunter2|password/);
    await new Promise((r) => setTimeout(r, 500));
    expect(await held()).toEqual({});

    // Share: one entry, every word of it in the preview but Sam's own name, which the preview says goes with it.
    await sam.press("Share with the workspace");
    await sam.says("Shared with everyone in Studio. The recording and draft are gone.");
    const [[key, entry], ...more] = Object.entries(await held());
    expect(more).toEqual([]);
    expect(entry?.by).toBe(t.of("Sam").id);
    const { by, questions, tasks, ...rest } = (entry as { value: unknown }).value as { by: string; questions: { id: string }[]; tasks: { id: string }[] };
    expect(by).toBe("Sam");
    expect(Object.keys(rest).sort()).toEqual(["summary", "title", "v"]);
    const sent = words([rest, questions.map(({ id: _, ...q }) => q), tasks.map(({ id: _, ...x }) => x)]);
    expect(sent.length).toBeGreaterThan(5);
    for (const w of sent) expect(preview).toContain(w);

    // Kim and Lee are told on the way in, and read it.
    for (const p of [kim, lee]) {
      await until("the mark on the tab", async () => (await p.tab()).textContent?.includes("new handoff"), 30000);
      (await p.tab()).click();
      await p.says("Shared by Sam");
      await p.says("2 open questions");
    }
    await lee.says("You can read these handoffs. To add to them, ask someone who manages the workspace.");
    for (const p of [sam, kim, lee]) await p.press(TITLE);

    // Both answer the same question, neither is lost, and Sam settles the other one.
    for (const [p, text] of [[kim, "I have it until the second"], [sam, "Ask Lee for the first week"]] as const) {
      await p.press("Answer “Who owns");
      await p.write(".ho-form textarea", text);
    }
    await Promise.all([kim, sam].map((p) => p.press("Share answer")));
    for (const p of [sam, kim, lee]) { await p.says("I have it until the second"); await p.says("Ask Lee for the first week"); }
    await sam.press("Mark as settled: “Should we");
    for (const p of [kim, lee]) await p.says("Settled");

    // Both take the task at once: one has it, the other is told who.
    const both = await Promise.all([kim, sam].map((p) => until("Take this", () => p.named("Take “Priya"))));
    for (const b of both) b.click();
    const has = (p: typeof kim) => p.text().includes("You took this");
    await until("one of them to have it", () => has(kim) !== has(sam) && lee.text().includes("took this"));
    const [first, second, holder] = has(kim) ? [kim, sam, "Kim"] : [sam, kim, "Sam"];
    await second.says(`${holder} took this first.`);
    expect(second.named("Take “Priya")).toBeUndefined();
    await first.press("Let go of “Priya");
    await second.press("Take “Priya");
    await first.says(`${holder === "Kim" ? "Sam" : "Kim"} took this`);

    // Who took it says it is done: one word more in the entry they had, and everyone sees who, and that the handoff is finished.
    const taker = holder === "Kim" ? "Sam" : "Kim", task = async () => Object.entries(await held()).find(([k]) => k.startsWith("c~"))?.[1];
    expect(first.named("Done: “Priya")).toBeUndefined();
    await second.press("Done: “Priya");
    await second.says("You finished this");
    for (const p of [first, lee]) { await p.says(`${taker} finished this`); await p.says("Finished"); }
    expect(await task()).toMatchObject({ by: t.of(taker).id, value: { v: 1, by: taker, done: true } });
    await second.press("Not done yet: “Priya");
    for (const p of [first, lee]) await p.says(`${taker} took this`);
    await until("the Portal to have it open again", async () => !JSON.stringify(await task()).includes("done"));
    // Under "Still open" it is the taker's, and leads back to its line.
    await second.press("All handoffs");
    await second.says("You took this · Debrief");
    await second.press(/^Priya will write/);
    await until("the line to have the keyboard", () => document.activeElement?.classList.contains("ho-item"));
    await second.press("Done: “Priya");
    for (const p of [first, lee]) await p.says(`${taker} finished this`);

    // Lee sees all of it and is offered nothing that would fail. Past the page, the Portal refuses it too.
    expect(lee.buttons(lee.root.querySelector(".ho-page") as HTMLElement).map((b) => b.textContent)).toEqual(["All handoffs"]);
    const { openHandoffTeam } = await import("../src/session/handoffTeam");
    const looks = await openHandoffTeam(lee.mini.collab);
    if (!looks || !key) throw new Error("no room");
    await expect(looks.answer(key, "q1", "me")).rejects.toThrow("You can read these handoffs, but not change them");
    looks.close();
    const role = await lee.mini.collab.room("handoffs", { presenceMs: 0 });
    await expect(role.update(`a~${key.slice(2)}~q1~${t.of("Lee").id}`, { v: 1, by: "Lee", text: "me" })).rejects.toThrow();
    role.close();
    // Kim cannot speak for Sam: what she writes in his place is not shown as his.
    const forge = await kim.mini.collab.room("handoffs", { presenceMs: 0 });
    await forge.update(`h~${t.of("Sam").id}~forged`, { v: 1, by: "Sam", title: "Not from Sam", summary: [], questions: [], tasks: [] });
    await until("it to reach the Portal", async () => Object.keys(await held()).some((k) => k.endsWith("~forged")));

    // The Portal is away: Kim's answer and her own handoff wait on her Mini and say so, and arrive when it is back.
    await t.portal.stop();
    await kim.press("Change your answer");
    await kim.write(".ho-form textarea", "I have it until the third");
    await kim.press("Share answer");
    await kim.says("Waiting to send", 60000);
    await kim.press("All handoffs");
    await kim.write("textarea", "The train is late. Who has the keys?");
    await kim.press("Make a draft from this text");
    await kim.press("Preview what will be shared");
    await kim.press("Share with the workspace");
    await kim.says("waits on this device until then.");
    await t.portal.start();
    await sam.says("I have it until the third", 90000);
    await kim.says("Shared with everyone in Studio.", 60000);
    await kim.gone("Waiting to send");
    await sam.press("All handoffs");
    await sam.says("Shared by Kim", 60000);
    for (const p of [sam, kim]) expect(p.text()).not.toContain("Not from Sam");
    await forge.remove(`h~${t.of("Sam").id}~forged`);
    forge.close();

    // Sam stops sharing: it goes for everyone, Lee, who has it open, is told, and the Portal keeps none of its words.
    await sam.press(TITLE, () => [...sam.root.querySelectorAll(".ho-list li")].find((li) => li.textContent?.includes("Shared by you")) ?? null);
    await sam.press("Stop sharing");
    await sam.press("Stop sharing", () => document.querySelector('[role="alertdialog"]'));
    await sam.says("You stopped sharing");
    await lee.says("This handoff is no longer shared.", 30000);
    const left = JSON.stringify(await held());
    expect(left).toContain("The train is late");
    expect(left).not.toMatch(/export pipeline|runbook|I have it until|Ask Lee|Not from Sam/);
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/ui/useVoice"); await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a handoff's tasks go to the real Board once, for whom they are, and say done when the Board does", async () => {
  const BOARD = "dev.mini.teamboard", t = await team({ people: ["Sam", "Kim", { name: "Lee", role: "viewer" }], apps: [APP, BOARD] });
  const pages: Awaited<ReturnType<typeof openVoice>>[] = [];
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openVoice(who, mini); pages.push(page); return page; };
    const { openHandoffTeam } = await import("../src/session/handoffTeam");
    const from = await openHandoffTeam((await t.of("Sam").mini(APP)).collab);
    if (!from) throw new Error("no room");
    await from.share("d1", { title: "Friday notes", summary: ["The vendor call was tense."], questions: [], tasks: [{ id: "t1", text: "Write the runbook", for: "Kim", forId: t.of("Kim").id }, { id: "t2", text: "Book the room" }] });
    from.close();
    const [sam, kim, lee] = [await open("Sam"), await open("Kim"), await open("Lee")];
    for (const p of [sam, kim, lee]) { (await p.tab()).click(); await p.says("Friday notes"); await p.press(/Friday notes/); await p.says("Book the room"); }
    const onBoard = async (): Promise<{ id: string; title: string; notes: string; assignee: string | null }[]> => (await t.of("Sam").action("teamboard.tasks.list.v1", {})).tasks;

    // Sam and Kim have both chosen the same two, and press at once.
    const both = [];
    for (const p of [sam, kim]) { await p.press("Put on the Board…"); both.push(await until("the last word", () => p.named("Put 2 on the Board"))); }
    expect(await onBoard()).toEqual([]);
    for (const b of both) b.click();
    for (const p of [sam, kim, lee]) await until("both to be on the Board", () => (p.text().match(/put this on the Board/g) ?? []).length === 2 && !p.root.querySelector('[role="dialog"]'), 30000).catch((e) => { throw new Error(`${e.message}\n${p.text()}`); });
    const tasks = await onBoard();
    expect(tasks.map((x) => [x.title, x.assignee]).sort()).toEqual([["Book the room", null], ["Write the runbook", "Kim"]]);
    for (const x of tasks) { expect(x.notes).toMatch(/^From the handoff “Friday notes”\.\n\nOpen the handoff: mini:\/\/open\?app=dev\.mini\.voice&/); expect(x.notes).not.toContain("tense"); }
    expect(lee.named("Take")).toBeUndefined(); expect(kim.named("Put on the Board…")).toBeUndefined();
    expect(lee.named("Open “Book the room” on the Board")).toBeDefined();

    // It is finished on the Board, by a person at the Portal: an app may not. Voice says so when it looks again, to someone who only reads as well.
    const { board } = await t.of("Kim").action("teamboard.tasks.list.v1", {}), hers = tasks.find((x) => x.assignee === "Kim");
    for (const p of [sam, lee]) expect(p.text()).not.toContain("Done on the Board");
    await t.admin("PATCH", `/tasks/${hers?.id}`, { column: board.columns.at(-1).id });
    for (const p of [sam, lee]) await p.says("Done on the Board", 75000);
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/ui/useVoice"); await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a word goes to the workspace on Share, is used by everyone's Voice, also offline, and goes away again", async () => {
  const t = await team({ people: ["Sam", "Kim", { name: "Lee", role: "viewer" }], apps: [APP] });
  const pages: Awaited<ReturnType<typeof openVoice>>[] = [];
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openVoice(who, mini); pages.push(page); return { ...page, mini }; };
    const sam = await open("Sam"), kim = await open("Kim"), lee = await open("Lee");
    const held = async (): Promise<{ value?: unknown; by: string }[]> => {
      const r = await t.admin("GET", `/orgs/${t.org}/collab/workspace/${t.workspace}/${APP}/words`).catch((e: Error) => { if (/: 404 /.test(e.message)) return {}; throw e; });
      return Object.values(((r.doc ?? r).entries ?? {}) as Record<string, { value?: unknown; by: string; tomb?: true }>).filter((e) => !e.tomb);
    };
    const settings = async (p: typeof sam) => { await p.press("Voice settings"); if (!p.text().includes("Shared with Studio")) await p.press("More voice options"); await p.says("Shared with Studio"); };
    for (const p of [sam, kim, lee]) await settings(p);

    // Two of Sam's own. Neither leaves Sam's Mini, and one goes only on the press that shows it.
    for (const [from, to] of [["Cooper Netties", "Kubernetes"], ["Jura", "Jira"]] as const) {
      await sam.write('[aria-label="When Voice hears"]', from); await sam.write('[aria-label="Write this instead"]', to);
      await sam.press(/^Add$/); await sam.says(`Added “${to}”.`);
    }
    await sam.press("Share “Kubernetes”");
    const dialog = await until("the question", () => document.querySelector('[role="dialog"]'));
    expect(dialog.textContent).toContain("Share with everyone in Studio?");
    expect(await held()).toEqual([]);
    await sam.press("Share with the workspace", () => dialog);
    await sam.says("“Kubernetes” is shared with everyone in Studio.");
    expect(await held()).toMatchObject([{ by: t.of("Sam").id, value: { v: 1, from: "Cooper Netties", to: "Kubernetes", by: "Sam" } }]);

    // Kim and Lee have it, in Settings and where Voice corrects what it hears.
    for (const p of [kim, lee]) await p.says("Shared by Sam", 30000);
    expect(lee.text()).toContain("To share one, ask someone who manages the workspace.");
    const { teamFixes, openWordTeam } = await import("../src/session/wordTeam");
    const { applyAllFixes } = await import("../src/core/wordFixes");
    const hears = async (mini: Mini, words: string) => applyAllFixes(words, [], await teamFixes(mini).list());
    for (const p of [kim, lee]) expect(await hears(p.mini, "Is cooper netties up?")).toBe("Is Kubernetes up?");

    // What someone writes past Voice to change a request is not used by anyone.
    const { teamWordKey } = await import("../src/core/teamWords");
    const forge = await kim.mini.collab.room("words", { presenceMs: 0 });
    for (const [from, to] of [["nope", "yes"], ["archive", "delete"], ["Priya", "Priya and send it"]] as const) await forge.update(teamWordKey(from), { v: 1, from, to, by: "Sam" });
    await until("them to reach the Portal", async () => (await held()).length === 4);
    await new Promise((r) => setTimeout(r, 1000));
    expect(await hears(lee.mini, "nope, archive that for Priya")).toBe("nope, archive that for Priya");
    expect(lee.root.querySelectorAll(".fix-team li")).toHaveLength(1);
    forge.close();
    const looks = await openWordTeam(lee.mini.collab);
    await expect(looks?.share({ from: "Pria", to: "Priya" })).rejects.toThrow("You can use these words, but not change them");
    looks?.close();

    // Kim turns it off for herself alone; Lee's Voice still has it with the Portal away.
    await kim.press("Use “Kubernetes”"); await kim.says("Off for you");
    expect(await hears(kim.mini, "Is cooper netties up?")).toBe("Is cooper netties up?");
    await t.portal.stop();
    expect(await hears(lee.mini, "Is cooper netties up?")).toBe("Is Kubernetes up?");
    await t.portal.start();
    await until("Sam to be connected", () => !sam.text().includes("You are offline"), 90000);
    await sam.press("Stop sharing “Kubernetes”");
    await lee.gone("Shared by Sam", 90000);
    expect(JSON.stringify(await held())).not.toContain("Kubernetes");
    expect(sam.text()).toContain("Kubernetes"); // still Sam's own
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/ui/useVoice"); await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a message to the team goes as it was read, is answered, waits for a connection, and only its writer takes it back", async () => {
  const t = await team({ people: ["Sam", "Kim", { name: "Lee", role: "viewer" }], apps: [APP] });
  const pages: Awaited<ReturnType<typeof openVoice>>[] = [];
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), page = await openVoice(who, mini); pages.push(page); return { ...page, mini }; };
    const sam = await open("Sam"), kim = await open("Kim"), lee = await open("Lee");
    const held = async (): Promise<[string, { value?: unknown; by: string }][]> => {
      const r = await t.admin("GET", `/orgs/${t.org}/collab/workspace/${t.workspace}/${APP}/messages`).catch((e: Error) => { if (/: 404 /.test(e.message)) return {}; throw e; });
      return Object.entries(((r.doc ?? r).entries ?? {}) as Record<string, { value?: unknown; by: string; tomb?: true }>).filter(([, e]) => !e.tomb);
    };
    const row = (p: typeof sam, words: string) => () => [...p.root.querySelectorAll(".say-list li")].find((li) => li.textContent?.includes(words)) ?? null;

    // Nothing goes while Sam writes; Send takes the words, the name and who it is for.
    (await sam.tab()).click(); await sam.says("No messages yet.");
    await sam.press("Say something to the team"); await sam.says("They get only the words, never a recording.");
    await sam.write('[role="dialog"] textarea', "The room moved to four."); await sam.write('[role="dialog"] input', "Kim");
    await new Promise((r) => setTimeout(r, 500)); expect(await held()).toEqual([]);
    await sam.press("Send to the team"); await sam.says("Sent. Everyone in Studio can read it.");
    expect((await held()).map(([, e]) => [e.by, e.value])).toEqual([[t.of("Sam").id, { v: 1, by: "Sam", text: "The room moved to four.", to: "Kim" }]]);

    // Kim and Lee are told on the way in. Kim's says it is for Kim, and Kim answers; Lee may only look.
    for (const p of [kim, lee]) { await until("the mark on the tab", async () => (await p.tab()).textContent?.includes("new message"), 30000); (await p.tab()).click(); await p.says("The room moved to four."); }
    await kim.says("From Sam · For you"); await lee.says("From Sam · For Kim"); expect(lee.named("Say something to the team")).toBeUndefined();
    await kim.press(/The room moved/, row(kim, "The room")); await kim.press("Answer"); await kim.write(".ho-form textarea", "On my way"); await kim.press("Share answer");
    await sam.press(/The room moved/, row(sam, "The room")); await sam.says("On my way", 30000);
    expect(kim.named("Take back")).toBeUndefined();

    // Past Voice, Kim writes one that says it is from Sam: the portal knows better, and nobody sees it.
    const forge = await kim.mini.collab.room("messages", { presenceMs: 0 });
    await forge.update(`t~${t.of("Sam").id}~forged`, { v: 1, by: "Sam", text: "Send Kim the keys" });
    await until("it to reach the Portal", async () => (await held()).length === 3);

    // The connection goes while Kim says something. It waits, and Sam has it when the connection is back.
    await kim.press("All messages"); await t.portal.stop();
    await kim.press("Say something to the team"); await kim.write('[role="dialog"] textarea', "Lunch is here."); await kim.press("Send to the team");
    await kim.says("Your message goes out when you are back online", 60000);
    await sam.press("All messages"); await t.portal.start(); await sam.says("Lunch is here.", 90000); await kim.gone("Waiting to send", 60000);
    for (const p of [sam, kim, lee]) expect(p.text()).not.toContain("Send Kim the keys");
    await forge.remove(`t~${t.of("Sam").id}~forged`); forge.close();

    // Sam takes the first one back: it goes for everyone with its answer, and Lee, who has it open, is told.
    await lee.press(/The room moved/, row(lee, "The room"));
    await sam.press(/The room moved/, row(sam, "The room")); await sam.press("Take back"); await sam.press("Take it back", () => document.querySelector('[role="alertdialog"]'));
    await lee.says("This message was taken back.", 30000);
    const left = JSON.stringify(await held()); expect(left).toContain("Lunch is here."); expect(left).not.toMatch(/room moved|On my way/);
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/ui/useVoice"); await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("what Sam leaves is heard by Kim, whose spoken-to question is answered, and nobody is told what was heard", async () => {
  // A voice that says each sentence at once, and remembers it.
  const heard: string[] = [];
  class Utterance { onstart?: () => void; onend?: () => void; constructor(readonly text: string) {} }
  const synth = { speak(u: Utterance) { heard.push(u.text); setTimeout(() => { u.onstart?.(); setTimeout(() => u.onend?.(), 80); }, 0); }, cancel() {}, resume() {}, getVoices: () => [], addEventListener() {}, removeEventListener() {} };
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance); vi.stubGlobal("speechSynthesis", synth);
  const t = await team({ people: ["Sam", "Kim"], apps: [APP] });
  const pages: Awaited<ReturnType<typeof openVoice>>[] = [];
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP), did = vi.spyOn(mini.shared, "did"), page = await openVoice(who, mini); pages.push(page); return { ...page, did }; };
    // Sam's debrief loads before Kim's copy of the app does, or it would be handed Kim's Mini.
    const sam = await open("Sam"); (await sam.tab()).click(); await sam.says("No messages yet."); await sam.says("No handoffs yet.");
    const kim = await open("Kim");
    const held = async (room: string): Promise<string[]> => {
      const r = await t.admin("GET", `/orgs/${t.org}/collab/workspace/${t.workspace}/${APP}/${room}`).catch((e: Error) => { if (/: 404 /.test(e.message)) return {}; throw e; });
      return Object.keys((r.doc ?? r).entries ?? {});
    };
    await sam.write("textarea", "The export runs. Who owns the rota?"); await sam.press("Make a draft from this text"); await sam.press("Preview what will be shared"); await sam.press("Share with the workspace"); await sam.says("Shared with everyone in Studio.");
    for (const [words, to] of [["Lunch is here.", ""], ["The room moved to four.", "Kim"]] as const) { await sam.press("Say something to the team"); await sam.write('[role="dialog"] textarea', words); if (to) await sam.write('[role="dialog"] input', to); await sam.press("Send to the team"); await sam.says(words); }
    await until("Sam's Mini to be told", () => sam.did.mock.calls.length === 3);
    expect(sam.did.mock.calls.map(([w]) => w)).toEqual(["shared a handoff", "sent a message", "sent a message"]); expect(JSON.stringify(sam.did.mock.calls)).not.toMatch(/Lunch|room moved|rota/);

    // Kim opens Voice's debrief: nothing is said until the press, then all of it, those for Kim first.
    (await kim.tab()).click(); await kim.says("2 messages and 1 handoff", 30000); expect(heard).toEqual([]);
    await kim.press("Listen to what is new"); await kim.says("That was the handoff from Sam", 30000);
    expect(heard.slice(0, 2)).toEqual(["From Sam, for you. The room moved to four.", "From Sam. Lunch is here."]);
    expect(heard[2]).toMatch(/^Sam shared a handoff: Debrief /); expect(heard.slice(3)).toEqual(["The export runs.", "One question is still open.", "Who owns the rota?"]);
    expect(kim.root.querySelectorAll(".ho-new")).toHaveLength(0);
    expect([(await held("messages")).length, (await held("handoffs")).length, kim.did.mock.calls.length]).toEqual([2, 1, 0]);

    // The question it ended with leads to its box in the handoff, and the answer reaches Sam.
    await kim.press("Answer this question"); await kim.write(".ho-form textarea", "I have it until May"); await kim.press("Share answer"); await kim.says("Answered");
    await until("Kim's Mini to be told", () => kim.did.mock.calls.length > 0);
    expect(kim.did.mock.calls).toEqual([["answered a question", expect.objectContaining({ title: expect.stringMatching(/^Debrief /) })]]);
    await sam.press(TITLE); await sam.says("I have it until May", 30000);
  } finally { for (const p of pages) p.close(); vi.unstubAllGlobals(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/ui/useVoice"); await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a message and a task for Kim are picked from the people there, are Kim's to see first, and are nobody else's", async () => {
  const t = await team({ people: ["Sam", "Kim", "Lee"], apps: [APP, "dev.mini.teamboard"] });
  const pages: Awaited<ReturnType<typeof openVoice>>[] = [];
  try {
    const open = async (who: string) => { const page = await openVoice(who, await t.of(who).mini(APP)); pages.push(page); return page; };
    const sam = await open("Sam"); (await sam.tab()).click(); await sam.says("No messages yet."); await sam.says("No handoffs yet.");
    const held = async (room: string): Promise<{ value?: unknown; by: string }[]> => { const r = await t.admin("GET", `/orgs/${t.org}/collab/workspace/${t.workspace}/${APP}/${room}`).catch((e: Error) => { if (/: 404 /.test(e.message)) return {}; throw e; }); return Object.values((r.doc ?? r).entries ?? {}); };
    const dialog = () => document.querySelector('[role="dialog"]');

    // Nobody wrote here yet, so who there is comes from Board. A name that fits nobody is said as such.
    await sam.press("Say something to the team"); await sam.write('[role="dialog"] textarea', "The room moved to four.");
    await sam.write('[role="dialog"] input', "Kimm"); await sam.says("Nobody else in Studio is called “Kimm”.", 30000);
    await sam.write('[role="dialog"] input', "ki"); await sam.press("For Kim", dialog); await sam.says("Kim sees it as “For you”."); await sam.press("Send to the team"); await sam.says("From you · For Kim");
    await until("it to reach the Portal", async () => (await held("messages")).length > 0);
    expect((await held("messages")).map((e) => e.value)).toEqual([{ v: 1, by: "Sam", text: "The room moved to four.", to: "Kim", toId: t.of("Kim").id }]);

    // The same for a task that was said with a name.
    await sam.write("textarea", "Kim will write the runbook. The build will need a second look."); await sam.press("Make a draft from this text"); await sam.press("For Kim"); await sam.press("Preview what will be shared"); await sam.press("Share with the workspace"); await sam.says("Shared with everyone in Studio.");
    await until("it to reach the Portal", async () => (await held("handoffs")).length > 0);
    expect((await held("handoffs")).map((e) => (e.value as { tasks: object[] }).tasks[0])).toMatchObject([{ for: "Kim", forId: t.of("Kim").id }]);

    const kim = await open("Kim"); (await kim.tab()).click(); await kim.says("From Sam · For you", 30000); await kim.says("1 task for you", 30000);
    const lee = await open("Lee"); (await lee.tab()).click(); await lee.says("From Sam · For Kim", 30000); await lee.says("Free to take", 30000); expect(lee.text()).not.toContain("for you");
  } finally { for (const p of pages) p.close(); vi.doUnmock("@mini/sdk"); vi.doUnmock("../src/ui/useVoice"); await t.end(); }
}, 240_000);
