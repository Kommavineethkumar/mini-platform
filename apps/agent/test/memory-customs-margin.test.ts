// Customs (moonshots.html#customs; BUILD.md row 5): the stop rule's margin, on fixtures. A run in Room A is stopped at the
// border only when a note kept in Room B answers its question clearly better, on the words, than anything A (or shared
// memory) has. Each row is a realistic question and the notes in each Room; `stop` is what a person would expect.
import { describe, expect, it } from "vitest";
import { CUSTOMS_MARGIN, CUSTOMS_MIN_WORDS, DEFAULT_MEMORY_CONFIG, MemoryEngine, customsChipText, customsNote, wordMatch, type MemoryContext, type Who } from "../src/core/memory";
import { contentSet } from "../src/core/memory/text";
import { runTurn } from "../src/core/loop";
import { MemoryKv } from "../src/core/store";
import { FakePlatform, done, opts, text } from "./fake";

/** The value, or a failed test: in place of a non-null assertion. */
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const DAY = 86_400_000;
const T0 = 1_700_000_000_000;
const person: Who = { author: "person" };
const BASE: MemoryContext = { workspace: "w1", chatId: "c1" };
const ATLAS: MemoryContext = { ...BASE, room: "rm_atlas001", roomName: "Client Atlas" };
const BIRCH: MemoryContext = { ...BASE, room: "rm_birch001", roomName: "Client Birch" };

/** A note: its text, how many days before the question it was written, and how important it was marked. */
type Note = string | { text: string; age?: number; importance?: number; pinned?: boolean };
interface Row {
  name: string;
  /** Asked from Room A (Client Atlas). */
  ask: string;
  atlas?: Note[];
  birch?: Note[];
  shared?: Note[];
  stop: boolean;
}

const ROWS: Row[] = [
  // Should stop: the answer is kept in Birch.
  { name: "short question only Birch answers", ask: "Birch quote", atlas: ["Atlas renews on 1 June"], birch: ["Birch was last quoted 9% off for 250 seats"], stop: true },
  { name: "short question, Atlas has nothing at all", ask: "Birch seats?", birch: ["Birch has 250 seats"], stop: true },
  { name: "long question only Birch answers", ask: "Can you remind me what discount we last quoted Birch for their 250 seat renewal?", atlas: ["Atlas renewal is on 1 June"], birch: ["Birch was last quoted 9% off for 250 seats"], stop: true },
  { name: "casing and plurals", ask: "BIRCH SEAT COUNTS", atlas: ["Atlas uses Slack for support"], birch: ["Birch seat count is 250"], stop: true },
  { name: "plural in the note, singular in the question", ask: "birch invoice", birch: ["Birch invoices go to accounts@birch"], stop: true },
  { name: "Birch answers far better even though Atlas's weak match is newer and important", ask: "Birch discount on seats", atlas: [{ text: "Atlas seat count is 400", age: 0, importance: 5 }], birch: [{ text: "Birch discount was 9% on 250 seats", age: 90, importance: 3 }], stop: true },
  { name: "stop words around a question that names Birch", ask: "what is the name of the person that we talk to at Birch about billing", atlas: ["Atlas billing contact is Dana"], birch: ["Birch billing contact is Priya"], stop: true },
  { name: "a possessive", ask: "Birch's seats?", atlas: ["Atlas likes short calls"], birch: ["Birch has 250 seats"], stop: true },
  { name: "a one word question only Birch answers", ask: "Invoices?", birch: ["Birch invoices go to the finance team"], stop: true },
  { name: "a pasted paragraph that is about Birch's quote", ask: "Here is the thread from yesterday. They asked whether the Birch quote still stands for 250 seats or whether the discount changed after the call, and want an answer by Friday.", atlas: ["Atlas renewal is on 1 June"], birch: ["Birch was last quoted 9% off for 250 seats"], stop: true },
  // Should stop, and only because the stemmer matches one word in two forms (memory-stem.test.ts).
  { name: "renewal in the question, renews in the note", ask: "When is the Birch renewal?", atlas: ["Atlas likes short calls"], birch: ["Birch renews on 3 March"], stop: true },
  { name: "paid in the question, payments in the note", ask: "Has Birch paid the last invoice?", atlas: ["Atlas invoices are paid by card"], birch: ["Birch payments arrive late and invoice 42 is still open"], stop: true },
  { name: "negotiation in the question, negotiated in the note", ask: "Birch negotiation notes", atlas: ["Atlas notes are in the shared drive"], birch: ["We negotiated 9% off with Birch in May"], stop: true },
  { name: "deployment in the question, deploys in the note", ask: "Birch deployment?", atlas: ["Atlas deploys on Tuesdays"], birch: ["Birch deploys only on Friday evenings"], stop: true },
  { name: "approval in the question, approved in the note", ask: "Who gave the Birch approval?", atlas: ["Atlas approvals go through Dana"], birch: ["Birch quote was approved by their finance lead"], stop: true },
  { name: "replied in the question, replies in the note", ask: "Birch replied?", atlas: ["Atlas replies within a day"], birch: ["Birch replies come from the procurement desk"], stop: true },
  { name: "agreement in the question, agreed in the note", ask: "Birch agreement", atlas: ["Atlas agreement is signed"], birch: ["Birch agreed to the new terms in writing"], stop: true },
  // Should not stop: Atlas (or shared memory) answers as well.
  { name: "both Rooms answer alike", ask: "When does the contract renew?", atlas: ["Atlas contract renews on 1 June"], birch: ["Birch contract renews on 3 March"], stop: false },
  { name: "both answer alike, Birch's is newer", ask: "When does the contract renew?", atlas: [{ text: "Atlas contract renews on 1 June", age: 60 }], birch: [{ text: "Birch contract renews on 3 March", age: 0 }], stop: false },
  { name: "both answer alike, Birch's is marked important", ask: "when does the contract renew", atlas: [{ text: "Atlas contract renews on 1 June", importance: 1 }], birch: [{ text: "Birch contract renews on 3 March", importance: 5 }], stop: false },
  { name: "both answer alike, Birch's is newer and important", ask: "contract renewal date", atlas: [{ text: "Atlas contract renewal date is 1 June", age: 45, importance: 2 }], birch: [{ text: "Birch contract renewal date is 3 March", age: 0, importance: 5 }], stop: false },
  { name: "shared memory answers", ask: "What is the staging server called?", shared: ["The staging server is called Orion"], birch: ["Birch staging server is called Vega"], stop: false },
  { name: "only stop words", ask: "what is it about?", birch: ["It is about Birch"], stop: false },
  { name: "a stray word in a long question", ask: "Please summarise this page and list the three main points for me", birch: ["Birch wants a one page report every week"], stop: false },
  { name: "a stray word in a short task", ask: "Draft a reply to Sam", birch: ["Birch replies slowly in August"], stop: false },
  { name: "a pinned Birch note that shares no word", ask: "What time is stand-up?", atlas: ["Atlas likes short calls"], birch: [{ text: "Birch is our biggest client", pinned: true }], stop: false },
  { name: "the same question without the Room's name", ask: "who do we talk to about billing", atlas: ["Atlas billing contact is Dana"], birch: ["Birch billing contact is Priya"], stop: false },
  { name: "both answer alike, the notes differ in length", ask: "contract renewal date", atlas: ["Atlas contract renewal date is 1 June"], birch: ["Birch contract renewal date is 3 March, signed by their finance lead after a long review of the terms"], stop: false },
  { name: "two stray words in a pasted paragraph", ask: "Write a short status update for the team about this week's release, the open bugs, the flaky tests and what we plan to ship next", birch: ["Birch team gets a status call every Monday"], stop: false },
  { name: "Atlas answers better", ask: "Atlas pricing", atlas: ["Atlas pricing is 400 seats at 12% off"], birch: ["Birch pricing is per seat"], stop: false },
  // Should not stop: Atlas answers in another form of the word, which only the stemmer sees.
  { name: "Atlas says renews where the question says renewal", ask: "When is the renewal?", atlas: ["Atlas renews on 1 June"], birch: ["Birch renewal is on 3 March"], stop: false },
  // Should not stop: two different words that a careless stemmer would make one, tipping the question to Birch.
  { name: "general is not generate", ask: "Generate the weekly report", atlas: ["Atlas weekly report goes out on Mondays"], birch: ["Birch general manager reads the weekly report"], stop: false },
  { name: "station is not state", ask: "Which station is closest to the office?", atlas: ["Atlas office is near the station"], birch: ["Birch office is in another state, closest to the airport"], stop: false },
  { name: "comment is not the com of a web address", ask: "Where do page comments go?", atlas: ["Atlas comments go to Dana"], birch: ["Birch page is birch.com and questions go to Priya"], stop: false },
];

async function stopOf(row: Row) {
  const kv = new MemoryKv();
  const notes: { ctx: MemoryContext; n: Note }[] = [...(row.shared ?? []).map((n) => ({ ctx: BASE, n })), ...(row.atlas ?? []).map((n) => ({ ctx: ATLAS, n })), ...(row.birch ?? []).map((n) => ({ ctx: BIRCH, n }))];
  const ages = notes.map(({ n }) => (typeof n === "string" ? 7 : (n.age ?? 7)));
  const oldest = Math.max(0, ...ages);
  let t = T0;
  const e = new MemoryEngine({ kv, config: { ...DEFAULT_MEMORY_CONFIG }, now: () => t });
  // Write oldest first, moving the clock forward, so each note has its age when the question is asked.
  const order = notes.map((x, i) => ({ ...x, age: ages[i] })).sort((a, b) => b.age - a.age);
  for (const { ctx, n, age } of order) {
    t = T0 + (oldest - age) * DAY;
    const req = typeof n === "string" ? { text: n } : { text: n.text, ...(n.importance ? { importance: n.importance } : {}), ...(n.pinned ? { pinned: true } : {}) };
    const r = await e.save({ ...req, scope: "workspace" }, ctx, person);
    expect(r.status, `${row.name}: ${typeof n === "string" ? n : n.text}`).toBe("saved");
  }
  t = T0 + oldest * DAY;
  return e.across(ATLAS, { query: row.ask });
}

describe("the customs stop rule, on a table of questions", () => {
  for (const row of ROWS) {
    it(`${row.stop ? "stops" : "does not stop"}: ${row.name}`, async () => {
      const stop = await stopOf(row);
      expect(!!stop).toBe(row.stop);
      if (stop) expect(stop).toMatchObject({ room: "rm_birch001", roomName: "Client Birch" });
    });
  }
});

const textOf = (n: Note) => (typeof n === "string" ? n : n.text);

describe("the margin sits between the two sides of the table", () => {
  it("every stop is at least the margin ahead, and every row that must not stop is short of it", () => {
    const gaps = ROWS.map((row) => {
      const q = contentSet(row.ask, "match");
      const best = (ns: Note[] = []) => ns.map((n) => wordMatch(q, textOf(n))).reduce((a, b) => (b.share > a.share ? b : a), { words: 0, share: 0 });
      const out = best(row.birch);
      const inside = Math.max(best(row.atlas).share, best(row.shared).share);
      const eligible = out.words >= CUSTOMS_MIN_WORDS || (out.share === 1 && out.words > 0);
      return { row, gap: eligible ? out.share - inside : -1 };
    });
    const stops = gaps.filter((g) => g.row.stop).map((g) => g.gap);
    const passes = gaps.filter((g) => !g.row.stop).map((g) => g.gap);
    // The tightest cases on each side: a value anywhere between them gives the same table.
    expect(Math.min(...stops)).toBeGreaterThanOrEqual(CUSTOMS_MARGIN - 1e-9);
    expect(Math.max(...passes)).toBeLessThan(CUSTOMS_MARGIN);
  });
});

/** Every string in a value, joined; not its keys or a block's `type`, which are the request's shape, not its words. */
const strings = (x: unknown): string =>
  typeof x === "string" ? x : Array.isArray(x) ? x.map(strings).join(" ") : x && typeof x === "object" ? Object.entries(x).filter(([k]) => k !== "type").map(([, v]) => strings(v)).join(" ") : "";

/** Every token in a text, as the model would see it: lower case, letters and digits, nothing dropped. */
const raw = (s: string) => new Set(s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));

describe("the customs note never carries the other Room's words", () => {
  for (const row of ROWS.filter((r) => r.stop)) {
    it(`says only where it is kept: ${row.name}`, async () => {
      // What the run gets because Birch's notes exist, measured against the same run with them gone.
      const seen = async (withBirch: boolean) => {
        const p = new FakePlatform({ script: [[text("ok"), done()]] });
        const e = new MemoryEngine({ kv: p.store, now: () => 1000 });
        for (const n of row.shared ?? []) await e.save({ text: textOf(n) }, {}, person);
        for (const n of row.atlas ?? []) await e.save({ text: textOf(n) }, { room: ATLAS.room, roomName: ATLAS.roomName }, person);
        if (withBirch) for (const n of row.birch ?? []) await e.save({ text: textOf(n) }, { room: BIRCH.room, roomName: BIRCH.roomName }, person);
        const r = await runTurn(p, { text: row.ask, options: opts({ context: { room: ATLAS.room, roomName: ATLAS.roomName } }) });
        return { sent: strings(p.requests.map((q) => [q.system, q.messages])), steps: strings(r.run.steps), stop: r.run.steps.find((s) => s.customs)?.customs };
      };
      const before = await seen(false);
      const after = await seen(true);
      expect(after.stop).toMatchObject({ room: "rm_birch001", roomName: "Client Birch" });
      const allowed = raw(`Customs: ${customsNote(must(after.stop, "customs stop"))}`);
      const fresh = [...raw(after.sent)].filter((w) => !raw(before.sent).has(w));
      expect(fresh.filter((w) => !allowed.has(w))).toEqual([]);
      // No content word of Birch's notes reaches the model, the step or the chip, unless the question, Atlas, the Room's
      // name or the run's own instructions already have it.
      const own = raw([row.ask, ...(row.atlas ?? []).map(textOf), ...(row.shared ?? []).map(textOf), "Client Birch", before.sent].join(" "));
      const birchOnly = [...raw((row.birch ?? []).map(textOf).join(" "))].filter((w) => !own.has(w) && contentSet(w).size > 0);
      expect(birchOnly.length).toBeGreaterThan(0);
      const chip = raw(customsChipText(must(after.stop, "customs stop")));
      for (const w of birchOnly) {
        expect(raw(after.sent).has(w), `"${w}" reached the model`).toBe(false);
        expect(raw(after.steps).has(w), `"${w}" is on a step`).toBe(false);
        expect(chip.has(w), `"${w}" is on the chip`).toBe(false);
      }
    });
  }
});
