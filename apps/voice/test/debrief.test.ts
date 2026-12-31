import { describe, expect, it } from "vitest";
import {
  buildDraft, buildPreview, countTerm, debriefMarkdown, editLine, handoffNotes, looksSensitive, renameTerm, resolveAssignee, setExcerptRemoved, setKeepTranscript, setProject, setTaskAssignee, sentences, taskTitle,
  type Member, type PreviewItem,
} from "../src/core/debrief";
import { DebriefSession, localDay, MAX_DEBRIEF_MS, type DebriefPlatform } from "../src/session/debrief";
import type { Clip, Recording } from "../src/platform/recorder";

const MEMBERS: Member[] = [
  { id: "u1", name: "Priya Nair" },
  { id: "u2", name: "Sam Lee" },
  { id: "u3", name: "Sam Ito" },
  { id: "u4", name: "Marta Gomez" },
];
const PROJECT = { id: "p1", name: "Apollo" };

// A fixture transcript, as speech-to-text would give it: no punctuation fixes, one sensitive aside.
const FIXTURE =
  "We finished the export pipeline and it is running on the staging data. " +
  "The retry logic held up under the synthetic load test. " +
  "Priya will write the rollback runbook. " +
  "Sam should check the dashboards on Monday. " +
  "Assign the cleanup of old buckets to Marta. " +
  "We need to update the readme before the demo. " +
  "The admin password is hunter2hunter2 and the card number is 4111 1111 1111 1111. " +
  "Do we know if the vendor supports the new format? " +
  "Open question who owns the on-call rota.";

const draftOf = (members: Member[] = MEMBERS) => buildDraft({ id: "d1", transcript: FIXTURE, today: "2026-11-21", members, project: PROJECT });

describe("debrief draft", () => {
  it("keeps every thing to do as a task, however many a long debrief holds", () => {
    const d = buildDraft({ id: "d", transcript: Array.from({ length: 80 }, (_, i) => `Priya will check item ${i + 1}. Item ${i + 1} went well.`).join(" "), today: "2026-11-21", members: MEMBERS });
    expect([d.tasks.length, d.summary.length, d.tasks.at(-1)?.text]).toEqual([80, 80, "Priya will check item 80"]);
    expect(new Set(d.tasks.map((t) => t.id)).size).toBe(80);
  });
  it("makes one task of a thing that is said twice in the same words", () => {
    const d = buildDraft({ id: "d", transcript: "Remind me to call the caterer. It went well. Remind me to call the caterer! We should ask Ben.", today: "2026-11-21" });
    expect([d.tasks.map((t) => t.text), d.summary.map((l) => l.text)]).toEqual([["Remind me to call the caterer", "Ask Ben"], ["It went well."]]);
  });
  it("splits a transcript into a summary, open questions and proposed tasks", () => {
    const d = draftOf();
    const visible = d.summary.filter((l) => !d.excerpts.find((x) => x.id === l.from)!.removed).map((l) => l.text);
    expect(visible).toEqual(["We finished the export pipeline and it is running on the staging data.", "The retry logic held up under the synthetic load test."]);
    expect(d.questions.map((l) => l.text)).toEqual(["Do we know if the vendor supports the new format?", "who owns the on-call rota."]);
    expect(d.tasks.map((t) => t.text)).toEqual([
      "Priya will write the rollback runbook", "Sam should check the dashboards on Monday", "Assign the cleanup of old buckets to Marta", "Update the readme before the demo",
    ]);
    expect(d.keepTranscript).toBe(false);
  });

  it("splits what was said only where a sentence ends, not at a point in a price, a time, a title, an address or a file name", () => {
    const whole = [
      "The rent is 3.5 lakh a month.", "Call the shop at 5 p.m. tomorrow.", "Pay Ravi by 10.30 a.m. on Friday.", "Dr. Smith will send the report.", "Bring fruit, e.g. apples.", "The list is in budget.xlsx now.",
      "Send it to mini.example/files today.", "Is it v2.0?", "Take room No. 5.",
    ];
    expect(sentences(whole.join(" "))).toEqual(whole);
    expect(sentences("We met at 5 p.m. The price is agreed.We ship on Monday! (It went well.) \"Good.\" Next one")).toEqual(["We met at 5 p.m.", "The price is agreed.", "We ship on Monday!", "(It went well.)", "\"Good.\"", "Next one"]);
    const d = buildDraft({ id: "d", transcript: "It costs 3.5 lakh. Call the shop at 5 p.m. tomorrow.", today: "2026-11-21" });
    expect([d.summary.map((l) => l.text), d.tasks.map((t) => t.text)]).toEqual([["It costs 3.5 lakh."], ["Call the shop at 5 p.m. tomorrow"]]);
  });
  it("takes the number off a line of a typed list, and keeps the thing to do", () => {
    const d = buildDraft({ id: "d", transcript: "1. Buy milk\n2) Call the driver\n10. The hall is booked", today: "2026-11-21" });
    expect([d.tasks.map((t) => t.text), d.summary.map((l) => l.text)]).toEqual([["Buy milk", "Call the driver"], ["The hall is booked"]]);
  });
  it("is quick with a long text on one line that has no end of a sentence in it", () => {
    const at = performance.now();
    expect(sentences("1.5 p.m ".repeat(25_000))).toHaveLength(1);
    expect(performance.now() - at).toBeLessThan(1000);
  });
  it("splits sentences in languages with full stops of their own", () => {
    expect(sentences("हमने कीमत तय की। दुकान को कौन बताएगा? कल फ़ोन करना है।")).toEqual(["हमने कीमत तय की।", "दुकान को कौन बताएगा?", "कल फ़ोन करना है।"]);
    expect(sentences("我们谈好了价格。谁告诉商店？明天打电话！")).toEqual(["我们谈好了价格。", "谁告诉商店？", "明天打电话！"]);
    expect(buildDraft({ id: "d", transcript: "我们谈好了价格。谁告诉商店？", today: "2026-11-21" }).questions.map((q) => q.text)).toEqual(["谁告诉商店？"]);
  });
  it("leaves out a mail address that was said, whole", () => {
    const d = buildDraft({ id: "d", transcript: "It went well. Her address is meena@example.com for the invoice.", today: "2026-11-21", project: PROJECT });
    expect(d.excerpts.map((x) => [x.text, x.flagged])).toEqual([["It went well.", false], ["Her address is meena@example.com for the invoice.", true]]);
    expect(handoffNotes(d)).not.toContain("meena");
  });
  it("corrects a name in any script, and never inside a longer word", () => {
    const heard = (transcript: string) => buildDraft({ id: "d", transcript, today: "2026-11-21" });
    // राम is the start of रामा: the sign after it belongs to the same word.
    expect(renameTerm(heard("राम और रामा आए।"), "राम", "श्याम").summary.map((l) => l.text)).toEqual(["श्याम और रामा आए।"]);
    expect(renameTerm(heard("告诉小王明天来。"), "小王", "小黄").summary.map((l) => l.text)).toEqual(["告诉小黄明天来。"]);
    expect(countTerm(heard("告诉小王明天来。"), "小王")).toEqual({ draft: 1, transcript: 1 });
  });
  it("hears the whole of a name with an accent in it", () => {
    const said = (t: string, members: Member[] = []) => resolveAssignee(t, members);
    expect(said("Assign the poster to Renée.").heard).toBe("Renée");
    expect(said("José will call the shop.").heard).toBe("José");
    expect(said("Émilie Côté should book it.", [{ id: "e", name: "Émilie Côté" }]).member?.id).toBe("e");
  });
  it("names a task by what is to be done, not by how it was said", () => {
    const said: [string, string][] = [
      ["I need to call the van driver tomorrow.", "Call the van driver tomorrow"], ["and then we should book the hall", "Book the hall"], ["Let's ask Ravi", "Ask Ravi"],
      ["I'll send the invoice", "Send the invoice"], ["We're going to paint the door", "Paint the door"], ["TODO: we still have to pay Meena", "Pay Meena"],
      ["Meena will send the address by Monday", "Meena will send the address by Monday"], ["We will not ship on Friday", "We will not ship on Friday"], ["We should be ready by nine", "We should be ready by nine"], ["I will", "I will"],
    ];
    for (const [from, to] of said) expect(taskTitle(from), from).toBe(to);
  });

  it("removes what looks like a secret or a number before the person even looks", () => {
    const d = draftOf();
    const risky = d.excerpts.find((x) => x.text.includes("hunter2"))!;
    expect(risky.flagged && risky.removed).toBe(true);
    expect(looksSensitive("call me on +44 7700 900123")).toBe(true);
    expect(looksSensitive("mail priya@example.com")).toBe(true);
    expect(looksSensitive("the staging data is fine")).toBe(false);
  });

  it("only proposes an assignee for an exact spoken match, never from pronouns or ambiguous names", () => {
    const d = draftOf();
    const who = Object.fromEntries(d.tasks.map((t) => [t.text.split(" ")[0] + t.id, t.assignee]));
    expect(who.Priyat1.member?.id).toBe("u1"); // "Priya will …": one Priya
    expect(who.Samt2.member).toBeNull(); // two Sams
    expect(who.Samt2.note).toMatch(/Sam Lee or Sam Ito/);
    expect(who.Assignt3.member?.id).toBe("u4"); // explicit "assign … to Marta"
    expect(who.Updatet4.member).toBeNull(); // "We need to"
    for (const s of ["I will send it", "Someone should check", "He will call them", "They need to decide", "It will ship Friday"]) expect(resolveAssignee(s, MEMBERS).member).toBeNull();
    expect(resolveAssignee("Zed will do it", MEMBERS)).toMatchObject({ member: null, heard: "Zed" });
    expect(resolveAssignee("Priya will do it", [])).toMatchObject({ member: null, heard: "Priya" });
  });

  it("matches nobody before a project is chosen, then once the members are known", () => {
    const d0 = buildDraft({ id: "d", transcript: "Priya will write the runbook.", today: "2026-11-21" });
    expect(d0.tasks[0].assignee.member).toBeNull();
    const d1 = setProject(d0, PROJECT, MEMBERS);
    expect(d1.tasks[0].assignee.member?.id).toBe("u1");
  });

  it("corrects a misheard name everywhere and matches assignees again", () => {
    const d0 = buildDraft({ id: "d", transcript: "Pria will write the runbook. Pria also found the bug in staging.", today: "2026-11-21", members: MEMBERS });
    expect(d0.tasks[0].assignee.member).toBeNull();
    const d1 = renameTerm(d0, "Pria", "Priya");
    expect(d1.tasks[0].text).toBe("Priya will write the runbook");
    expect(d1.excerpts.map((x) => x.text)).toEqual(["Priya will write the runbook.", "Priya also found the bug in staging."]);
    expect(d1.tasks[0].assignee.member?.id).toBe("u1");
    expect(renameTerm(d1, "Priyanka", "X")).toEqual(d1); // whole words only, nothing to change
  });

  it("keeps a person's own assignee choice when names are matched again", () => {
    let d = draftOf();
    d = setTaskAssignee(d, "t2", "u3");
    d = setProject(d, PROJECT, MEMBERS);
    expect(d.tasks[1].assignee.member?.id).toBe("u3");
    d = setTaskAssignee(d, "t1", null);
    expect(setProject(d, PROJECT, MEMBERS).tasks[0].assignee.member).toBeNull();
  });
});

describe("debrief preview", () => {
  it("is exactly what is sent: summary and questions in one handoff card, then the included tasks", () => {
    let d = draftOf();
    d = editLine(d, "tasks", "t4", { included: false });
    const p = buildPreview(d)!;
    expect(p.blocked).toEqual([]);
    expect(p.items.map((i) => [i.kind, i.title])).toEqual([
      ["handoff", "Debrief 2026-11-21"], ["task", "Priya will write the rollback runbook"], ["task", "Sam should check the dashboards on Monday"], ["task", "Assign the cleanup of old buckets to Marta"],
    ]);
    expect(p.items[0].notes).toBe(handoffNotes(d));
    expect(p.items[0].notes).toContain("Open questions");
    expect(p.items[1].assignee).toEqual({ id: "u1", name: "Priya Nair" });
    expect(p.items[2].assignee).toBeNull();
    expect(p.transcriptIncluded).toBe(false);
    expect(JSON.stringify(p)).not.toMatch(/hunter2|4111/);
  });

  it("shares the transcript only when asked, and never an excerpt the person removed", () => {
    let d = draftOf();
    expect(buildPreview(d)!.items[0].notes).not.toMatch(/Transcript/);
    d = setKeepTranscript(d, true);
    d = setExcerptRemoved(d, "x2", true); // the retry-logic sentence
    const p = buildPreview(d)!;
    expect(p.transcriptIncluded).toBe(true);
    expect(p.items[0].notes).toMatch(/Transcript/);
    expect(p.items[0].notes).toMatch(/export pipeline/);
    expect(p.items[0].notes).not.toMatch(/retry logic/);
    expect(p.items[0].notes).not.toMatch(/hunter2|4111/);
  });

  it("drops the summary line, question or task that came from a removed excerpt", () => {
    let d = draftOf();
    d = setExcerptRemoved(d, "x3", true); // "Priya will write the rollback runbook."
    d = setExcerptRemoved(d, "x8", true); // the vendor question
    const p = buildPreview(d)!;
    expect(p.items.map((i) => i.title)).not.toContain("Priya will write the rollback runbook");
    expect(p.items[0].notes).not.toMatch(/vendor/);
    d = setExcerptRemoved(d, "x3", false);
    expect(buildPreview(d)!.items.map((i) => i.title)).toContain("Priya will write the rollback runbook");
  });

  it("will not preview without a project, and blocks a secret the person put back or typed", () => {
    expect(buildPreview({ ...draftOf(), project: null })).toBeNull();
    let d = editLine(draftOf(), "summary", "s1", { text: "The admin password is hunter2hunter2" });
    expect(buildPreview(d)!.blocked.join(" ")).toMatch(/secret/);
    d = editLine(d, "summary", "s1", { text: "Export pipeline is done" });
    expect(buildPreview(d)!.blocked).toEqual([]);
    for (const g of ["summary", "questions"] as const) for (const l of d[g]) d = editLine(d, g, l.id, { included: false });
    for (const t of d.tasks) d = editLine(d, "tasks", t.id, { included: false });
    expect(buildPreview(d)!.blocked.join(" ")).toMatch(/nothing to share/);
  });

  it("changes the digest when anything that would be sent changes", () => {
    const d = draftOf();
    const a = buildPreview(d)!.digest;
    expect(buildPreview(d)!.digest).toBe(a);
    expect(buildPreview(editLine(d, "tasks", "t1", { text: "Write the runbook" }))!.digest).not.toBe(a);
    expect(buildPreview(setKeepTranscript(d, true))!.digest).not.toBe(a);
  });
});

// ---------------------------------------------------------------- the session, with synthetic audio and fake host

interface Calls { started: number; cancelled: number; created: Array<{ project: string; key: string; title: string; payload: string }>; transcribed: Clip[] }
function fixture(over: Partial<DebriefPlatform> & { failCreateAt?: number[] } = {}) {
  const calls: Calls = { started: 0, cancelled: 0, created: [], transcribed: [] };
  let clock = 1_000_000;
  let n = 0;
  let createCalls = 0;
  const timers: Array<{ ms: number; fn: () => void; live: boolean }> = [];
  const clip: Clip = { mime: "audio/webm", durationMs: 4200, peak: 0.3, audio: async () => "U1lOVEhFVElD" }; // synthetic: base64 of "SYNTHETIC"
  const platform: DebriefPlatform = {
    now: () => clock,
    newId: () => `d${++n}`,
    after: (ms, fn) => { const t = { ms, fn, live: true }; timers.push(t); return () => { t.live = false; }; },
    canRecord: () => true,
    startRecording: async () => { calls.started++; const r: Recording = { stop: async () => clip, cancel: () => { calls.cancelled++; } }; return r; },
    transcribeLocally: async (c) => { calls.transcribed.push(c); return FIXTURE; },
    projects: async () => [PROJECT, { id: "p2", name: "Other" }],
    members: async () => MEMBERS,
    createItem: async (project, item) => {
      createCalls++;
      if (over.failCreateAt?.includes(createCalls)) throw Object.assign(new Error("boom"), { code: "network_error" });
      calls.created.push({ project, key: item.key, title: item.title, payload: JSON.stringify(item) });
      return { id: `task${calls.created.length}` };
    },
    ...over,
  };
  const s = new DebriefSession(platform);
  return { s, calls, clip, timers, tick: (ms: number) => { clock += ms; } };
}

async function toPreview(f: ReturnType<typeof fixture>) {
  await f.s.start();
  await f.s.stop();
  await f.s.chooseProject(PROJECT);
  expect(f.s.showPreview()).toBe(true);
}

describe("debrief session", () => {
  it("never records until the person asks, and shows it is recording for the whole capture", async () => {
    const f = fixture();
    expect(f.calls.started).toBe(0);
    expect(f.s.state.phase).toBe("idle");
    expect(f.s.state.recordingSince).toBeNull();
    const seen: Array<[string, number | null]> = [];
    f.s.subscribe(() => seen.push([f.s.state.phase, f.s.state.recordingSince]));
    await f.s.start();
    expect(f.calls.started).toBe(1);
    expect(f.s.state.phase).toBe("capturing");
    expect(f.s.state.recordingSince).not.toBeNull();
    f.s.stop();
    await Promise.resolve();
    expect(seen.filter(([p]) => p === "capturing").every(([, t]) => t !== null)).toBe(true);
    expect(seen.filter(([p]) => p !== "capturing").every(([, t]) => t === null)).toBe(true);
  });

  it("turns a spoken debrief into a previewed handoff, and never sends audio or the raw recording", async () => {
    const f = fixture();
    await toPreview(f);
    expect(f.calls.transcribed).toHaveLength(1);
    expect(f.s.state.phase).toBe("previewing");
    const preview = f.s.state.preview!;
    expect(await f.s.publish()).toBe(true);
    expect(f.s.state.phase).toBe("published");
    expect(f.s.state.published).toEqual({ project: "Apollo", items: preview.items.length });
    expect(f.calls.created.map((c) => c.key)).toEqual(preview.items.map((i) => i.key));
    expect(f.calls.created.every((c) => c.project === "p1")).toBe(true);
    for (const c of f.calls.created) expect(c.payload).not.toMatch(/audio|U1lOVEhFVElD|webm|hunter2|4111/);
    expect(f.s.state.draft).toBeNull();
    expect(f.s.state.preview).toBeNull();
  });

  it("explains a denied microphone and keeps nothing, then can start again", async () => {
    let allow = false;
    const f = fixture({ startRecording: async () => { if (!allow) throw Object.assign(new Error("denied"), { name: "NotAllowedError" }); return { stop: async () => ({ mime: "audio/webm", durationMs: 1, peak: 0, audio: async () => "" }), cancel() {} }; } });
    await f.s.start();
    expect(f.s.state.phase).toBe("failed");
    expect(f.s.state.error).toMatchObject({ kind: "mic" });
    expect(f.s.state.error!.message).toMatch(/microphone/i);
    expect(f.s.state.draft).toBeNull();
    expect(f.s.state.recordingSince).toBeNull();
    allow = true;
    await f.s.start();
    expect(f.s.state.phase).toBe("capturing");
  });

  it("says so when the browser cannot record, and lets the person type instead", async () => {
    const f = fixture({ canRecord: () => false });
    await f.s.start();
    expect(f.s.state.error?.kind).toBe("unsupported");
    f.s.submitTranscript("Priya will write the runbook. Staging is stable.");
    expect(f.s.state.phase).toBe("draft");
  });

  it("keeps the recording through a transcription failure so it can be retried, then drops it", async () => {
    let fail = true;
    const f = fixture({ transcribeLocally: async () => { if (fail) throw new Error("model unavailable"); return FIXTURE; } });
    await f.s.start();
    await f.s.stop();
    expect(f.s.state.phase).toBe("transcribe_failed");
    expect(f.s.state.error?.kind).toBe("transcribe");
    expect(f.s.state.error!.message).toMatch(/still here/);
    expect(f.s.state.draft).toBeNull();
    fail = false;
    await f.s.retryTranscription();
    expect(f.s.state.phase).toBe("draft");
    expect(f.s.state.draft!.excerpts.length).toBeGreaterThan(5);
    await f.s.retryTranscription(); // nothing held any more
    expect(f.s.state.phase).toBe("draft");
  });

  it("without an on-device transcriber the recording goes nowhere: type or paste instead", async () => {
    const f = fixture({ transcribeLocally: undefined });
    expect(f.s.state.canTranscribeHere).toBe(false);
    await f.s.start();
    await f.s.stop();
    expect(f.s.state.phase).toBe("transcribe_failed");
    expect(f.s.state.error!.message).toMatch(/not sent anywhere/);
    f.s.submitTranscript("Staging is stable. Sam Lee will check the dashboards.");
    expect(f.s.state.phase).toBe("draft");
    expect(f.calls.created).toHaveLength(0);
  });

  it("tells silence from a draft", async () => {
    const f = fixture({ transcribeLocally: async () => "   " });
    await f.s.start();
    await f.s.stop();
    expect(f.s.state.phase).toBe("failed");
    expect(f.s.state.error?.kind).toBe("empty");
  });

  it("does not share an assignee reviewed for another project", async () => {
    const other = { id: "p2", name: "Cedar" };
    const f = fixture({ members: async (id) => id === PROJECT.id
      ? MEMBERS
      : [{ id: "u3", name: "Sam Ito" }, { id: "u_new", name: "Priya Nair" }] });
    f.s.submitTranscript(FIXTURE);
    await f.s.chooseProject(PROJECT);
    f.s.setAssignee("t1", "u3");
    await f.s.chooseProject(PROJECT);
    expect(f.s.state.draft?.tasks[0].assignee.member?.id).toBe("u3");
    await f.s.chooseProject(other);
    expect(f.s.showPreview()).toBe(true);
    expect(f.s.state.preview?.items.find((item) => item.key.endsWith(":t1"))?.assignee).toBeNull();
    expect(await f.s.publish()).toBe(true);
    const sent = f.calls.created.find((item) => item.key.endsWith(":t1"));
    expect(sent?.project).toBe(other.id);
    expect(sent?.payload).toContain('"assignee":null');
  });

  it("a cancelled draft leaves nothing behind and sends nothing", async () => {
    const f = fixture();
    await f.s.start();
    await f.s.stop();
    await f.s.chooseProject(PROJECT);
    f.s.showPreview();
    f.s.cancel();
    expect(f.s.state).toMatchObject({ phase: "cancelled", draft: null, preview: null, recordingSince: null, published: null });
    expect(await f.s.publish()).toBe(false);
    expect(f.calls.created).toHaveLength(0);
  });

  it("cancelling mid-recording releases the microphone; a late transcription never makes a draft", async () => {
    const f = fixture();
    await f.s.start();
    f.s.cancel();
    expect(f.calls.cancelled).toBe(1);
    expect(f.s.state.phase).toBe("cancelled");

    let release!: (t: string) => void;
    const g = fixture({ transcribeLocally: () => new Promise<string>((r) => { release = r; }) });
    await g.s.start();
    const stopping = g.s.stop();
    await Promise.resolve(); await Promise.resolve();
    expect(g.s.state.phase).toBe("transcribing");
    g.s.cancel();
    release(FIXTURE);
    await stopping;
    expect(g.s.state.phase).toBe("cancelled");
    expect(g.s.state.draft).toBeNull();
  });

  it("cancelling while the microphone is still opening stops it as soon as it opens", async () => {
    let open!: (r: Recording) => void;
    const f = fixture({ startRecording: () => new Promise<Recording>((r) => { open = r; }) });
    const starting = f.s.start();
    f.s.cancel();
    let cancelled = 0;
    open({ stop: async () => ({ mime: "", durationMs: 0, peak: 0, audio: async () => "" }), cancel: () => { cancelled++; } });
    await starting;
    expect(cancelled).toBe(1);
    expect(f.s.state.phase).toBe("cancelled");
  });

  it("stops by itself after the longest debrief", async () => {
    const f = fixture();
    await f.s.start();
    const t = f.timers.find((x) => x.ms === MAX_DEBRIEF_MS && x.live)!;
    expect(t).toBeDefined();
    t.fn();
    await new Promise((r) => setTimeout(r, 0));
    expect(f.s.state.phase).toBe("draft");
  });

  it("retries a publication that stopped half way without creating anything twice", async () => {
    const f = fixture({ failCreateAt: [3] });
    await toPreview(f);
    const total = f.s.state.preview!.items.length;
    expect(total).toBeGreaterThan(3);
    expect(await f.s.publish()).toBe(false);
    expect(f.s.state.phase).toBe("publish_failed");
    expect(f.s.state.error?.kind).toBe("publish");
    expect(f.s.state.error!.message).toMatch(/draft is still here/);
    expect(f.s.state.sent).toBe(2);
    expect(f.s.state.draft).not.toBeNull();
    f.s.setTitle("changed while failed"); // not allowed once a share has started
    expect(f.s.state.draft!.title).not.toBe("changed while failed");
    expect(await f.s.publish()).toBe(true);
    const keys = f.calls.created.map((c) => c.key);
    expect(keys).toHaveLength(total);
    expect(new Set(keys).size).toBe(total);
    expect(f.s.state.phase).toBe("published");
  });

  it("a draft edited after the preview must be previewed again before it is shared", async () => {
    const f = fixture();
    await toPreview(f);
    f.s.editLine("tasks", "t1", { text: "Something else" });
    expect(f.s.state.phase).toBe("draft");
    expect(f.s.state.preview).toBeNull();
    expect(await f.s.publish()).toBe(false);
    expect(f.calls.created).toHaveLength(0);
    expect(f.s.showPreview()).toBe(true);
    expect(f.s.state.preview!.items.map((i) => i.title)).toContain("Something else");
  });

  it("won't share without a named project, or while something sensitive is still in the text", async () => {
    const f = fixture();
    await f.s.start();
    await f.s.stop();
    expect(f.s.showPreview()).toBe(false);
    expect(f.s.state.error?.kind).toBe("blocked");
    await f.s.chooseProject(PROJECT);
    f.s.editLine("summary", "s1", { text: "token is sk-abcdefgh12345678" });
    expect(f.s.showPreview()).toBe(false);
    expect(f.s.state.phase).toBe("previewing");
    expect(await f.s.publish()).toBe(false);
    expect(f.calls.created).toHaveLength(0);
  });

  it("matches spoken names against the chosen project's members, and the person can correct a name first", async () => {
    const f = fixture({ transcribeLocally: async () => "Pria will write the runbook. Sam should check the dashboards." });
    await f.s.start();
    await f.s.stop();
    await f.s.chooseProject(PROJECT);
    expect(f.s.state.draft!.tasks.map((t) => t.assignee.member)).toEqual([null, null]);
    f.s.renameTerm("Pria", "Priya");
    expect(f.s.state.draft!.tasks[0].assignee.member?.id).toBe("u1");
    expect(f.s.state.draft!.tasks[1].assignee.note).toMatch(/Sam Lee or Sam Ito/);
    f.s.setAssignee("t2", "u2");
    f.s.showPreview();
    expect(f.s.state.preview!.items.filter((i) => i.kind === "task").map((i) => i.assignee?.name)).toEqual(["Priya Nair", "Sam Lee"]);
  });
});

it("names a debrief by the day on the person's own calendar", () => {
  expect(localDay(new Date(2026, 11, 24, 0, 30).getTime(), "en-GB")).toBe("24 December 2026");
  expect(localDay(new Date(2026, 0, 5, 23, 30).getTime(), "en-US")).toBe("January 5, 2026");
});

describe("the day a task names, in a project", () => {
  it("is in the preview and goes with the task, counted from when it was said", async () => {
    const made: PreviewItem[] = [], at = new Date(2026, 11, 24, 17, 5).getTime();
    let now = at;
    const s = new DebriefSession({
      now: () => now, newId: () => "d1", after: () => () => {}, canRecord: () => false, startRecording: async () => { throw new Error("not here"); },
      projects: async () => [PROJECT], members: async () => MEMBERS, createItem: async (_p, item) => { made.push(item); return { id: `t${made.length}` }; },
    });
    s.submitTranscript("The hall is booked. Priya will call the shop at 5 p.m. tomorrow. Marta will pay at 7.");
    now = at + 2 * 86_400_000;
    await s.chooseProject(PROJECT);
    expect(s.showPreview()).toBe(true);
    expect(s.state.preview?.items.map((i) => i.due?.start)).toEqual([undefined, "2026-12-25", undefined]);
    await s.publish();
    expect(made.map((i) => i.due?.start)).toEqual([undefined, "2026-12-25", undefined]);
  });
  it("is not in a handoff to the workspace, which has only the words", () => {
    const s = new DebriefSession({ now: () => new Date(2026, 11, 24).getTime(), newId: () => "d1", after: () => () => {}, canRecord: () => false, startRecording: async () => { throw new Error("not here"); }, projects: async () => [], members: async () => [], createItem: async () => ({ id: "t" }) });
    s.setTeam({ key: "ws", name: "Shop", share: async () => "k" });
    s.submitTranscript("Priya will call the shop tomorrow.");
    s.showPreview();
    expect(s.state.preview?.items.some((i) => i.due)).toBe(false);
  });
});

describe("the debrief as text for another app", () => {
  it("is clean markdown: a summary, open questions and tasks to tick", () => {
    const d = setTaskAssignee(buildDraft({ id: "d1", transcript: FIXTURE, today: "2026-11-21", members: MEMBERS, project: PROJECT }), "t2", "u2");
    expect(debriefMarkdown(d)).toEqual({
      title: "Debrief 2026-11-21",
      blocked: [],
      text: `## Summary

- We finished the export pipeline and it is running on the staging data.
- The retry logic held up under the synthetic load test.

## Open questions

- Do we know if the vendor supports the new format?
- who owns the on-call rota.

## Tasks

- [ ] Priya will write the rollback runbook (Priya Nair)
- [ ] Sam should check the dashboards on Monday (Sam Lee)
- [ ] Assign the cleanup of old buckets to Marta (Marta Gomez)
- [ ] Update the readme before the demo`,
    });
  });

  it("works without a project, and holds exactly the lines the project preview would", () => {
    let d = buildDraft({ id: "d1", transcript: FIXTURE, today: "2026-11-21" });
    d = editLine(d, "tasks", "t1", { included: false });
    d = editLine(d, "summary", "s1", { text: "  The export\n is done.  " });
    d = setExcerptRemoved(d, d.questions[0]?.from ?? "", true);
    for (const keep of [false, true]) {
      d = setKeepTranscript(d, keep);
      const text = debriefMarkdown(d).text, preview = buildPreview(setProject(d, PROJECT, []));
      const lines = text.split("\n").filter((l) => l.startsWith("- ")).map((l) => l.replace(/^- (\[ \] )?/, ""));
      const shared = [...(preview?.items[0]?.notes ?? "").split("\n").filter((l) => l.startsWith("- ")).map((l) => l.slice(2)), ...(preview?.items ?? []).slice(1).map((i) => i.title)];
      expect(lines).toEqual(shared);
      expect(text.includes("## Transcript")).toBe(keep);
      for (const gone of ["hunter2", "4111", "vendor", "rollback"]) if (gone !== "rollback" || !keep) expect(text).not.toContain(gone);
    }
  });

  it("is held back when nothing is left, or when something that looks like a secret is in it", () => {
    let d = buildDraft({ id: "d1", transcript: "All done.", today: "2026-11-21" });
    expect(debriefMarkdown(editLine(d, "summary", "s1", { included: false })).blocked).toEqual(["There is nothing to share: every line was removed."]);
    d = editLine(d, "summary", "s1", { text: "Call +1 415 555 0100 22" });
    expect(debriefMarkdown(d).blocked).toHaveLength(1);
  });
});
