// Said first (core/app/sayFirst.ts, docs/design/builder-says-first.md): before an app that other people use is changed, what the change
// means for them and for what they put in. An app nobody else has is changed as before, with no request more.
import type { ModelChunk } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import { commit, reviveApp, withApp } from "../src/core/app/history";
import { cleanChangePlan, changePlanMessages } from "../src/core/app/plan";
import { planForPeople, saidOf, withoutSaid } from "../src/core/app/planread";
import type { PromptMessage } from "../src/core/app/prompt";
import { LOOKS_SAID, lossWords, onlyLooks, saidAfter, saidByCode, saidIn } from "../src/core/app/sayFirst";
import { draftOf } from "../src/core/blueprints";
import { buildBuilderApp } from "../src/core/builderActions";
import { newsToTell, peopleUse } from "../src/core/published";
import { packDraft } from "../src/core/app/pack";
import { withRow } from "../src/core/persist";
import type { Draft, Said, SentTo } from "../src/core/types";
import { projectKey, PROJECTS_KEY } from "../src/widgets";

const table = (fields: string) => `{"leads":{"one":"lead","title":"name","fields":{"name":"text!",${fields}}}}`;
const page = (fields = '"phone":"text","stage":"choice: New | Won"', more = "") => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Leads</title>
<script type="application/json" data-mini-tables>${table(fields)}</script>
</head>
<body>
<main class="page">
<h1>Leads</h1>
<button id="add">Add lead</button>${more}
<p id="count">0</p>
</main>
<script>
const leads = mini.table("leads");
document.getElementById("add").addEventListener("click", () => leads.add({ name: "New lead" }));
</script>
</body>
</html>`;
const HEADER = { name: "Leads", description: "Who to call.", icon: "users", permissions: [] };
const BRIEF = "APP: Leads - Who to call.\nFOR: A sales team.\nDATA: leads (name, phone, stage).\nDONE WHEN:\n- Pressing Add lead adds a lead.";
const PEOPLE = "PEOPLE:\n- Each lead has a priority, and urgent leads come first.\nRECORDS: Stays: Every lead is still there. Leads from before have no priority yet.";
const LOSES = "PEOPLE: The phone is no longer part of a lead.\nRECORDS: Goes: Phone numbers people put in no longer show.";
const edit = (search: string, replace: string) => `@@SAY Done.\n<<<<<<< SEARCH\n${search}\n=======\n${replace}\n>>>>>>> REPLACE`;
const RELABEL = edit('<button id="add">Add lead</button>', '<button id="add">New lead</button>');

async function made(out?: SentTo[], plan?: string): Promise<Draft> {
  const app = await commit(undefined, { html: page(), header: HEADER, ask: "A list of leads", status: "done", ...(plan ? { plan } : {}) });
  const d: Draft = { ...withApp(draftOf("focus"), app), name: "Leads", id: "com.acme.leads", version: "1.0.1" };
  return out ? { ...d, sent: [{ version: "1.0.1", turn: app.turns[0]?.id ?? "", sha: app.turns[0]?.sha, out }] } : d;
}
function fake(replies: string[]) {
  const calls: { messages: PromptMessage[]; options: ModelOptions }[] = [];
  const model = async function* (messages: PromptMessage[], options: ModelOptions): AsyncIterable<ModelChunk> {
    const text = replies[calls.length];
    calls.push({ messages, options });
    if (text === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    yield { type: "text", text };
    yield { type: "done" };
  };
  return { model, calls };
}
/** One change the way Builder's window asks for it. `yes`: the answer when some of what people put in would go. */
async function change(d: Draft, ask: string, replies: string[], over: Partial<TurnRequest> = {}, yes = true) {
  const { model, calls } = fake(replies), said: Said[] = [], order: string[] = [];
  const r = await runTurn({
    draft: d, ask, model, signal: new AbortController().signal, plan: true, emit: (l) => order.push(l),
    ...(peopleUse(d) ? { sayFirst: (s: Said) => { said.push(s); order.push("said"); return s.goes ? Promise.resolve(yes) : undefined; } } : {}), ...over,
  });
  return { r, calls, said, order, turn: r.draft.app?.turns[r.draft.app.head] };
}

describe("who it is for", () => {
  it("is people the app was shared with", async () => {
    expect(peopleUse(await made(["shared"]))).toBe(true);
    expect(peopleUse(await made(["mini", "shared"]))).toBe(true);
    for (const out of [undefined, ["mini"], ["file"], ["asked"]] as (SentTo[] | undefined)[]) expect(peopleUse(await made(out))).toBe(false);
  });
  it("changes an app only its maker uses straight away: one request, and nothing said", async () => {
    for (const out of [undefined, ["mini"]] as (SentTo[] | undefined)[]) {
      const { calls, said, turn, order } = await change(await made(out, BRIEF), "Call the button New lead", [RELABEL]);
      expect(calls).toHaveLength(1);
      expect(said).toEqual([]);
      expect(turn?.said).toBeUndefined();
      expect(order).not.toContain(PROGRESS.saying);
    }
  });
  it("sends the same planning request for it as before", () => {
    const [plain] = changePlanMessages(BRIEF, "Add a priority"), [people] = changePlanMessages(BRIEF, "Add a priority", undefined, undefined, "", true);
    expect(plain?.content).not.toContain("PEOPLE:");
    expect(people?.content.startsWith(plain?.content ?? "-")).toBe(true);
    expect(people?.content).toContain("OTHER PEOPLE ALREADY USE THIS APP");
  });
});

describe("a change to an app that people use", () => {
  it("is said before anything is written, and goes on by itself", async () => {
    const { calls, said, order, turn } = await change(await made(["shared"], BRIEF), "Call the button New lead", [PEOPLE, RELABEL]);
    expect(said).toEqual([{ people: ["Each lead has a priority, and urgent leads come first."], records: "Every lead is still there. Leads from before have no priority yet." }]);
    expect(order.indexOf("said")).toBeGreaterThan(order.indexOf(PROGRESS.saying));
    expect(order.indexOf("said")).toBeLessThan(order.indexOf(PROGRESS.writing));
    // A short request of its own: the app's tables and the maker's words, no thinking, and not the page.
    expect(calls[0]?.options.maxTokens).toBeLessThanOrEqual(500);
    expect(calls[0]?.messages[1]?.content).toContain("Table leads: name text!");
    expect(calls[0]?.messages[1]?.content).toContain("Call the button New lead");
    expect(calls[0]?.messages[1]?.content).not.toContain("<button");
    expect(turn?.said).toEqual(said[0]);
  });
  it("comes with the plan of a large change, with no request more, and stays out of the plan", async () => {
    const plan = `CHANGE: A priority for each lead.\nDATA: leads.priority choice.\nDOES: Pick one.\nDONE WHEN: Each lead shows its priority.\n${PEOPLE}`;
    const { calls, said, turn } = await change(await made(["shared"], BRIEF), "Add a priority column to the list and sort by it", [plan, RELABEL]);
    expect(calls).toHaveLength(2);
    expect(said[0]?.records).toMatch(/^Every lead is still there/);
    expect(turn?.plan).toContain("DONE WHEN: Each lead shows its priority.");
    expect(turn?.plan).not.toMatch(/PEOPLE|RECORDS/);
    expect(calls[1]?.messages.map((m) => m.content).join("\n")).not.toContain("urgent leads come first");
  });
  it("of looks is said by code, with no request more", async () => {
    const { calls, said, turn } = await change(await made(["shared"], BRIEF), "Make the heading bigger", [RELABEL]);
    expect(calls).toHaveLength(1);
    expect(said).toEqual([LOOKS_SAID]);
    expect(turn?.said).toEqual(LOOKS_SAID);
  });
  it("that would take away what people put in waits, and Not now leaves everything as it was", async () => {
    const d = await made(["shared"], BRIEF);
    const no = await change(d, "We don't need phone numbers", [LOSES, RELABEL], {}, false);
    expect(no.said[0]?.goes).toBe(true);
    expect(no.calls).toHaveLength(1);
    expect(no.r).toMatchObject({ committed: false, status: "stopped", ask: "We don't need phone numbers" });
    expect(no.r.draft).toBe(d);
    expect((await change(d, "We don't need phone numbers", [LOSES, RELABEL])).r.committed).toBe(true);
  });
  it("never keeps that something stayed when it did not", async () => {
    // The model said that all stays, and then left the phone out.
    const drops = edit(table('"phone":"text","stage":"choice: New | Won"'), table('"stage":"choice: New | Won"'));
    const { turn } = await change(await made(["shared"]), "Call the button New lead", [PEOPLE, drops, drops]);
    expect(turn?.said?.goes).toBe(true);
    expect(turn?.said?.records).toBe("With this change people would stop seeing the phone of each lead. It is hidden, not deleted.");
    // Told once: not again as something the change took away by the way.
    expect((turn?.gone ?? []).join()).not.toMatch(/phone/i);
  });
  it("goes on when the model has no words for it, with what is true of every change", async () => {
    for (const reply of ["Sure!", "PEOPLE: Nicer.", ""]) {
      const { said, turn, r } = await change(await made(["shared"]), "Call the button New lead", [reply, RELABEL]);
      expect(said[0]?.records).toContain("Builder keeps what people put in");
      expect(r.committed).toBe(true);
      expect(turn?.said).toBeUndefined();
    }
  });
  it("asks a small-memory model for nothing more", async () => {
    const { calls, said } = await change(await made(["shared"]), "Call the button New lead", [RELABEL], { contextWindow: 8192 });
    expect(calls).toHaveLength(1);
    expect(said).toHaveLength(1);
  });
  it("stops when the person stops while it is worked out", async () => {
    const ctl = new AbortController();
    const model = async function* (): AsyncIterable<ModelChunk> { ctl.abort(); yield { type: "text", text: PEOPLE }; };
    const { r, said } = await change(await made(["shared"]), "Call the button New lead", [], { model, signal: ctl.signal });
    expect(r.status).toBe("stopped");
    expect(said).toEqual([]);
  });
});

describe("the words", () => {
  it("read the two parts, in plain words, and nothing without both", () => {
    expect(saidOf("PEOPLE: **It counts.**\n2. It sorts.\nRECORDS: **Goes:** the notes.")).toEqual({ people: ["It counts.", "It sorts."], records: "The notes.", goes: true });
    expect(saidOf('PEOPLE: Late chores show first (kept under "app:late").\nRECORDS: Stays - all of it.')).toEqual({ people: ["Late chores show first."], records: "All of it." });
    expect(saidOf("PEOPLE: a\nb\nc\nd\nRECORDS: ok")?.people).toEqual(["A", "B", "C"]);
    expect(saidOf(`PEOPLE: ${"x".repeat(900)}\nRECORDS: ok`)?.people[0]?.length).toBeLessThanOrEqual(220);
    expect(saidOf("RECORDS: Stays: all.")).toBeNull();
    expect(saidIn("<think>PEOPLE: no\nRECORDS: no</think>")).toBeNull();
  });
  it("leave the plan as it is without them", () => {
    const plan = "CHANGE: A priority for each lead in the list.\nDONE WHEN: It shows.";
    expect(withoutSaid(`${plan}\n${PEOPLE}`)).toBe(plan);
    expect(withoutSaid(`PEOPLE: a\nRECORDS: b\n${plan}`)).toBe(plan);
    expect(cleanChangePlan(withoutSaid(PEOPLE))).toBeNull();
    // A stored plan that has them all the same shows neither under another heading.
    expect(planForPeople(`${plan}\n${PEOPLE}`).flatMap((p) => p.lines).join()).not.toContain("priority, and");
  });
  it("know a change that is only about looks", () => {
    for (const ask of ["Make the heading bigger", "Use a calmer green", "make it darker", "Rounder buttons, softer colours"]) expect(onlyLooks(ask, page())).toBe(true);
    for (const ask of ["Make the phone field bigger", "Add a dark mode switch", "Remove the green button", "Make it blue and count the late ones", "Make it blue. Late leads go first.", "Sort leads by name", "Show Won leads in green", "Clean up old records"]) expect(onlyLooks(ask, page())).toBe(false);
  });
  it("say by code that what is taken out goes, when the ask names something people put in", () => {
    expect(saidByCode("Remove the phone", page()).goes).toBe(true);
    expect(saidByCode("Remove the phone button", page()).goes).toBeUndefined();
    expect(saidByCode("Remove the footer", page()).goes).toBeUndefined();
  });
  it("name at most three things that would no longer show", () => {
    expect(lossWords(["The a", "The b", "The c", "The d"].map((what) => ({ what, keep: "" })))).toBe("With this change people would stop seeing the a; the b; the c; and 1 more. It is hidden, not deleted.");
    expect(saidAfter(LOOKS_SAID, true, page(), page())).toEqual(LOOKS_SAID);
    expect(saidAfter(LOOKS_SAID, false, page(), page())).toBeUndefined();
    // A field that only got another name shows what was in it.
    const renamed = page('"mobile":"text","stage":"choice: New | Won"').replace('"title":"name",', '"title":"name","moved":{"mobile":"phone: text"},');
    expect(saidAfter(LOOKS_SAID, true, page(), renamed)?.goes).toBeUndefined();
  });
});

describe("afterwards", () => {
  it("stays with the change when the app is stored, and a broken one is left out", async () => {
    const { r, turn } = await change(await made(["shared"]), "Call the button New lead", [PEOPLE, RELABEL]);
    const raw = JSON.parse(JSON.stringify(r.draft.app));
    expect(reviveApp(raw)?.turns[1]?.said).toEqual(turn?.said);
    raw.turns[1].said = { people: [7, "ok"], records: 3 };
    expect(reviveApp(raw)?.turns[1]?.said).toBeUndefined();
  });
  it("is the first go at what people are told when it is shared", async () => {
    const one = await change(await made(["shared"]), "Call the button New lead", [PEOPLE, RELABEL]);
    expect(newsToTell(one.r.draft, one.r.draft.sent?.[0])?.text).toBe("Each lead has a priority, and urgent leads come first.");
    const two = await change(one.r.draft, "Make the heading bigger", [edit("<h1>Leads</h1>", '<h1 class="big">Leads</h1>')]);
    expect(newsToTell(two.r.draft, two.r.draft.sent?.[0])?.text).toBe(`Each lead has a priority, and urgent leads come first. ${LOOKS_SAID.people[0]}`);
    // A change with no words of its own: the page says what is new, as before.
    const app = await commit(two.r.draft.app, { html: page('"phone":"text","stage":"choice: New | Won","due":"date"'), ask: "Add a due date", status: "done" });
    expect(newsToTell(withApp(two.r.draft, app), two.r.draft.sent?.[0])?.text).toBe("New for each lead: due.");
  });
});

describe("through Mini's Agent", () => {
  const kvOf = (d: Draft) => {
    const at = { ...d, projectId: "p1" };
    const all = new Map<string, unknown>([[projectKey("p1"), packDraft(at)], [PROJECTS_KEY, withRow(null, at, 1)]]);
    return { all, kv: { get: async (k: string) => all.get(k) ?? null, set: async (k: string, v: unknown) => { all.set(k, v); } } };
  };
  const host = (replies: string[]) => ({ complete: fake(replies).model, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) });
  it("tells what the change means with the answer", async () => {
    const { kv } = kvOf(await made(["shared"]));
    const r = await buildBuilderApp(kv as never, host([PEOPLE, RELABEL]) as never, { app: "p1", change: "Call the button New lead" });
    expect(r.built).toBe(true);
    expect(r.next).toContain("Each lead has a priority, and urgent leads come first. Every lead is still there.");
  });
  it("does not make one that takes away what people put in: it waits in Builder", async () => {
    const { kv } = kvOf(await made(["shared"]));
    const r = await buildBuilderApp(kv as never, host([LOSES, RELABEL]) as never, { app: "p1", change: "We don't need phone numbers" });
    expect(r).toMatchObject({ built: false, needsApproval: true, version: 1 });
    expect(r.next).toContain("Nothing was changed.");
  });
  describe("while the person goes on with the app in Builder", () => {
    const build = async (meanwhile: (all: Map<string, unknown>, d: Draft) => void | Promise<void>) => {
      const d = await made(), { all, kv } = kvOf(d), h = host([RELABEL]);
      const slow = { ...h, complete: async function* (...a: Parameters<typeof h.complete>) { await meanwhile(all, d); yield* h.complete(...a); } };
      return { all, kept: () => all.get(projectKey("p1")) as Draft | null, run: () => buildBuilderApp(kv as never, slow as never, { app: "p1", change: "Call the button New lead" }) };
    };
    it("a version they made stays on screen, and what was asked waits for them", async () => {
      const b = await build(async (all, d) => { all.set(projectKey("p1"), packDraft({ ...d, projectId: "p1", app: await commit(d.app, { html: page().replace("<h1>Leads", "<h1>By hand"), ask: "By hand", status: "done" }) })); });
      const r = await b.run();
      expect(r).toMatchObject({ built: false, version: 2 });
      expect(b.kept()?.app?.html).toContain("By hand");
      expect(b.all.get("builder:change:p1")).toMatchObject({ text: "Call the button New lead" });
    });
    it("a name and a note they gave it stay with the new version", async () => {
      const b = await build((all, d) => { all.set(projectKey("p1"), packDraft({ ...d, projectId: "p1", name: "Prospects", notes: ["Keep it short"] })); });
      expect(await b.run()).toMatchObject({ built: true, name: "Prospects", version: 2 });
      expect(b.kept()).toMatchObject({ name: "Prospects", notes: ["Keep it short"] });
      expect((b.all.get(PROJECTS_KEY) as { name: string }[])[0].name).toBe("Prospects");
    });
    it("one they deleted does not come back", async () => {
      const b = await build((all) => { all.set(projectKey("p1"), null); all.set(PROJECTS_KEY, []); });
      await expect(b.run()).rejects.toMatchObject({ code: "conflict" });
      expect(b.kept()).toBeNull();
      expect(b.all.get(PROJECTS_KEY)).toEqual([]);
    });
  });
  it("changes an app nobody else has as before", async () => {
    const { kv } = kvOf(await made());
    const r = await buildBuilderApp(kv as never, host([RELABEL]) as never, { app: "p1", change: "Call the button New lead" });
    expect(r.next).toMatch(/^Built version 2/);
  });
});
