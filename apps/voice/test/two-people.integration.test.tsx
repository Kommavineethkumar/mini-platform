// @vitest-environment happy-dom
// A debrief handed to a workspace, for real: Sam and Kim are members, Lee may only look, and each has their own Mini with one Portal
// between them (tools/e2e/two-people.ts). Every press is in Voice's own page. What left Sam's Mini is read from the Portal itself.
// Skipped without MINI_E2E_BINARY. Not covered: recording (there is no microphone here, so the debrief is typed) and sharing to Board.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.voice";
/** The handoff's row: the title Voice gives it, after the initial of who shared it. */
const TITLE = /Debrief \d{4}-/;
const SPOKEN = "We finished the export pipeline. The vendor call was tense and that stays between us. Who owns the rota over the holidays? Should we launch in January? Priya will write the runbook. The admin password is hunter2hunter2.";

/** Voice's own page on this person's `mini`. Every page has its own copy of the app. */
async function openVoice(who: string, mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  // The view that listens is not open here, and nothing below needs it.
  const { emptyVoiceSession } = await import("@mini/sdk/voice-session");
  vi.doMock("../src/ui/useVoice", () => ({ useVoice: () => ({ state: emptyVoiceSession(), status: { state: "up" }, level: { current: 0 }, call: async () => undefined }) }));
  const [{ mountUi }, { createHost }, { readSettings }, { render }] = await Promise.all([import("../src/ui/mount"), import("../src/platform/host"), import("../src/core/settings"), import("preact"), import("../src/ui/Debrief"), import("../src/session/handoffTeam")]);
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
    tab: () => until("the debrief tab", () => [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.startsWith("Team debrief"))),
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
