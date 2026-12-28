// @vitest-environment node
// The small live view a made app gives the Dashboard and Home (core/app/liveWidget.ts), run as it ships in the package's worker.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveViews } from "../src/core/app/liveWidget";
import { tablesOf } from "../src/core/app/records";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import type { Draft } from "../src/core/types";
import { manifestProblems } from "../src/core/validate";
import { unzipStored } from "../src/core/zip";

const TABLES = {
  leads: { one: "lead", many: "leads", title: "company", fields: { company: "text!", phone: "text", city: "text", stage: "choice: New | Talking | Won", due: "date" } },
  trips: { one: "trip", many: "trips", title: "to", fields: { to: "text!", start: "date", end: "date" } },
  calls: { one: "call", many: "calls", title: "who", fields: { who: "text!", starts: "datetime", ends: "datetime" } },
  notes: { one: "note", many: "notes", title: "text", fields: { text: "text!", phone: "text" } },
};
type Tables = Record<string, object>;
const TEAM = "k3y9k3y9", ID = "local.crm";
const html = (tables: Tables, more = "") => `<!doctype html><html><head><title>Crm</title></head><body><main></main><script type="application/json" data-mini-tables>${JSON.stringify(tables)}</script><script>const leads = mini.table("${Object.keys(tables)[0]}");${more}</script></body></html>`;
const draft = (tables: Tables = TABLES, more = ""): Draft => ({ ...draftOf("live"), id: ID, name: "Crm", teamKey: TEAM, app: { html: html(tables, more), header: { name: "Crm", description: "Leads", icon: "users", permissions: [] }, turns: [], head: 0 } }) as unknown as Draft;

interface Item { id: string; title: string; subtitle?: string; badge?: string; tint?: string; time?: number; open: { app: string; view: string; params: object } }
interface Data { kind: string; title: string; value?: number; items?: Item[]; empty?: { text: string }; footer?: { text: string }; chosen?: { text: string; gone?: string }; series?: { points: [string, number][] }[]; glance?: { text: string } }
type Rows = Record<string, Record<string, object>>;
interface World { mine?: Rows; team?: Rows; joined?: boolean; refuse?: string; copy?: Rows; tables?: Tables; stopped?: boolean }

/** The widget as the host runs it: over the person's own storage and, when the app is in a team, the workspace's rooms. */
function live(w: World) {
  const text = unzipStored(installPackage(draft(w.tables)))["worker.js"] ?? "";
  const table = new Function(`return ${text.replace(/^\/\/.*\nexport default /, "").replace(/;\s*$/, "")}`)() as Record<string, (i: unknown, c: unknown) => Promise<Data>>;
  const kv = new Map<string, unknown>(Object.entries(w.mine ?? {}).flatMap(([t, rows]) => Object.entries(rows).map(([id, v]): [string, unknown] => [`tb:${t}:${id}`, { id, createdAt: 1, updatedAt: 1, ...v }])));
  for (const [t, rows] of Object.entries(w.copy ?? {})) for (const [id, value] of Object.entries(rows)) kv.set(`team/v1/ws/${t}/e/${id}`, { value, at: 1 });
  const calls: string[] = [];
  const cap = async (c: string, op: string, a: Record<string, unknown> = {}) => {
    calls.push(`${c}.${op}`);
    if (c === "collab.room") {
      if (w.refuse) throw Object.assign(new Error("no"), { code: w.refuse });
      if (!w.team) return { live: false, entries: [] };
      if (a.room === `${TEAM}.sharing`) return { live: true, entries: [{ id: "p-u", value: { on: true } }, { id: "sharing", value: { on: !w.stopped, at: 1, by: { id: "u", name: "Asha" } } }] };
      return { live: true, entries: Object.entries(w.team[String(a.room).slice(`${TEAM}.t-`.length)] ?? {}).map(([id, value]) => ({ id, value, seq: 1, by: "u", at: 1 })) };
    }
    if (op === "getPrefix") return { entries: [...kv].filter(([k]) => k.startsWith(String(a.prefix))).map(([key, value]) => ({ key, value })) };
    if (op === "get") return { value: a.key === "team/v1/in-use" && w.joined ? { at: "team/v1/ws/" } : (kv.get(String(a.key)) ?? null) };
    if (op === "getMany") return { values: {} };
    if (op === "list") return { keys: [...kv.keys()].filter((k) => k.startsWith(String(a.prefix ?? ""))) };
    throw new Error(`a widget only reads, not ${c}.${op}`);
  };
  return { read: (show?: string) => (table[`${ID}.live.v1`] as (i: unknown, c: unknown) => Promise<Data>)(show ? { show } : {}, { cap, actor: { kind: "app", appId: ID } }), calls };
}
const lines = (d: Data) => (d.items ?? []).map((i) => [i.title, i.subtitle ?? "", i.badge ?? "", i.tint ?? ""]);
const LEADS: Rows = { leads: {
  a: { company: "Acme", stage: "Talking", due: "2027-03-11", phone: "555 0101", createdAt: 30 },
  b: { company: "Birch", stage: "Won", due: "2027-03-01", createdAt: 20 },
  c: { company: "Cedar", stage: "New", due: "2027-03-08", createdAt: 10 },
  d: { company: "Dune", stage: "New", city: "Oslo", createdAt: 40 },
  x: { company: "Example", stage: "New", demo: true, createdAt: 50 },
  y: { company: "Archived", stage: "New", "~:old": { at: 60, by: "Asha" }, createdAt: 60 },
} };

beforeEach(() => { vi.useFakeTimers({ now: new Date(2027, 2, 10, 14, 30) }); });
afterEach(() => { vi.useRealTimers(); });

describe("what is in the package", () => {
  it("every app that keeps records has one, with choices made of its own tables, in a manifest Mini takes", () => {
    const m = draftToManifest(draft()) as { widgets: { id: string; title: string; placements: string[]; options: { choices: { value: string; label: string }[] }[] }[]; actions: { id: string; sideEffect: string }[] };
    expect(manifestProblems(m as never)).toEqual([]);
    expect(m.widgets.map((w) => [w.id, w.title])).toEqual([["live", "Leads"]]);
    expect(m.widgets[0]?.options[0]?.choices.map((c) => c.label)).toEqual(["What matters now", "Open leads", "Upcoming leads", "Leads by stage", "Newest leads", "Upcoming trips", "Newest trips", "Upcoming calls", "Newest calls", "Newest notes"]);
    expect(m.actions.find((a) => a.id === "local.crm.live.v1")?.sideEffect).toBe("none");
  });
  it("beside the one the app writes itself; none for an app without records", () => {
    const own = draftToManifest(draft(TABLES, `localStorage.setItem("app:widget", "{}");`)) as { widgets: { id: string }[] };
    expect(own.widgets.map((w) => w.id)).toEqual(["live", "summary"]);
    const bare = draft();
    (bare.app as { html: string }).html = "<!doctype html><html><head><title>Clock</title></head><body><script>document.title = 'x';</script></body></html>";
    expect((draftToManifest(bare) as { widgets?: unknown }).widgets).toBeUndefined();
  });
  it("its choices keep to what Mini lists, however many tables and long names there are", () => {
    const many = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`t${i}`, { one: "a very long name for one thing", many: "very long names for many things", fields: { name: "text!", stage: "choice: A | Done", day: "date" } }]));
    const views = liveViews(tablesOf(html(many)));
    expect(new Set(views.map((v) => v.id)).size).toBe(views.length);
    expect(views.every((v) => v.label.length <= 80)).toBe(true);
    expect(manifestProblems(draftToManifest(draft(many)) as never)).toEqual([]);
  });
});

describe("one person's records", () => {
  it("what is open, the late ones first, then by date; finished ones and examples stay out", async () => {
    const w = live({ mine: LEADS }), d = await w.read();
    expect([d.kind, d.title, d.value, d.chosen?.text, d.glance?.text]).toEqual(["list", "Open leads", 3, "Open leads", "1 late"]);
    expect(lines(d)).toEqual([["Cedar", "Due: Mar 8", "New", "warn"], ["Acme", "Due: tomorrow", "Talking", ""], ["Dune", "Oslo", "New", ""]]);
    expect(d.items?.[1]?.open).toEqual({ app: ID, view: "main", params: { table: "leads", record: "a" } });
    expect(JSON.stringify(d)).not.toContain("555");
    // A finished record that was due is not late, and nothing is ever written.
    expect(w.calls.every((c) => /get|list|read/.test(c))).toBe(true);
  });
  it("what the person picked", async () => {
    const mine: Rows = { ...LEADS, trips: { t: { to: "Oslo", start: "2027-03-09", end: "2027-03-12" }, u: { to: "Rome", start: "2027-04-02", end: "2027-04-05" }, v: { to: "Bonn", start: "2027-03-01", end: "2027-03-02" } }, calls: { c: { who: "Jo", starts: "2027-03-10T16:00", ends: "2027-03-10T16:30" }, d: { who: "Kim", starts: "2027-03-10T09:00", ends: "2027-03-10T09:30" }, e: { who: "Lee", starts: "2027-03-10T14:00", ends: "2027-03-10T15:00" } } };
    const w = live({ mine });
    expect(lines(await w.read("trips:next"))).toEqual([["Oslo", "Now, until Friday", "", "accent"], ["Rome", "Apr 2", "", ""]]);
    expect(lines(await w.read("calls:next")).map((l) => l.slice(0, 2))).toEqual([["Lee", "Now"], ["Jo", expect.stringMatching(/^Today, 4:00\sPM$/)]]);
    const by = await w.read("leads:by");
    expect([by.kind, by.title, by.value, by.series?.[0]?.points]).toEqual(["chart", "Leads by stage", 4, [["New", 2], ["Talking", 1], ["Won", 1]]]);
    expect((await w.read("leads:new")).items?.map((i) => i.title)).toEqual(["Dune", "Acme", "Birch", "Cedar"]);
  });
  it("a choice of a table that is not there any more says so and shows what matters", async () => {
    const d = await live({ mine: LEADS }).read("deals:open");
    expect([d.chosen?.gone, d.title]).toEqual(["show", "Open leads"]);
  });
  it("nothing kept, nothing open, nothing coming: a sentence each", async () => {
    expect((await live({}).read()).empty?.text).toBe("No leads yet. Open Crm to add one.");
    const won = live({ mine: { leads: { a: { company: "Acme", stage: "Won" } } } });
    expect((await won.read()).empty?.text).toBe("No open leads.");
    expect((await won.read("leads:next")).empty?.text).toBe("No leads coming up.");
  });
  it("an app of things with a day and no status shows the newest when nothing is ahead", async () => {
    const tables = { spending: { one: "expense", many: "expenses", title: "what", fields: { what: "text!", date: "date" } } };
    const d = await live({ tables, mine: { spending: { a: { what: "Lunch", date: "2027-03-09", createdAt: 5 } } } }).read();
    expect([d.title, d.items?.[0]?.title]).toEqual(["Newest expenses", "Lunch"]);
  });
  it("a phone number is never on the card", async () => {
    expect(JSON.stringify(await live({ mine: { notes: { a: { text: "Call", phone: "555 0101" } } } }).read("notes:new"))).not.toContain("555");
  });
});

describe("a team's records", () => {
  it("are the workspace's own, say who added the newest, and open as shared ones", async () => {
    const team = { leads: { a: { company: "Acme", stage: "New", addedBy: "Ben", createdAt: 9 } } }, w = live({ team, joined: true, mine: LEADS });
    const d = await w.read("leads:new");
    expect(lines(d)).toEqual([["Acme", "Ben", "New", ""]]);
    expect(d.items?.[0]?.open.params).toEqual({ sharedItem: "record:leads:a" });
    expect(d.footer).toBeUndefined();
  });
  it("show for a teammate who has not opened the app yet, unless they keep records of their own", async () => {
    const team = { leads: { a: { company: "Team lead", stage: "New" } } };
    expect((await live({ team }).read()).items?.map((i) => i.title)).toEqual(["Team lead"]);
    expect((await live({ team, mine: { leads: { m: { company: "My lead", stage: "New" } } } }).read()).items?.map((i) => i.title)).toEqual(["My lead"]);
  });
  it("in another language, and after an option got another word, it still knows what is finished, called off and late", async () => {
    const tables = {
      aufgaben: { one: "Aufgabe", many: "Aufgaben", title: "titel", fields: { titel: "text!", faelligAm: "date", status: "choice: Offen | Erledigt | Storniert" } },
      visits: { one: "visit", many: "visits", title: "what", was: { status: { Done: "Wrapped up" } }, fields: { what: "text!", status: "choice: Planned | Wrapped up" } },
    };
    const w = live({ tables, mine: {
      aufgaben: { a: { titel: "Dach", faelligAm: "2027-03-08", status: "Offen" }, b: { titel: "Boiler", faelligAm: "2027-03-09", status: "Erledigt" }, c: { titel: "Zaun", faelligAm: "2027-03-12", status: "Storniert" } },
      visits: { a: { what: "Roof", status: "Planned" }, b: { what: "Boiler", status: "Wrapped up" } },
    } });
    const d = await w.read();
    expect([d.value, d.items?.map((i) => [i.title, i.tint])]).toEqual([1, [["Dach", "warn"]]]);
    expect((await w.read("aufgaben:next")).items ?? []).toEqual([]);
    expect((await w.read("visits:open")).items?.map((i) => i.title)).toEqual(["Roof"]);
  });
  it("offline: the copy on this device, said to be one", async () => {
    const copy = { leads: { a: { company: "Acme", stage: "New" } } };
    const d = await live({ joined: true, copy }).read();
    expect([d.items?.map((i) => i.title), d.footer?.text]).toEqual([["Acme"], "Offline. This is how it was last time."]);
    expect((await live({ joined: true }).read()).empty?.text).toBe("Crm cannot reach your workspace right now.");
  });
  it("someone who may not see them any more gets nothing, not even from the copy on their device", async () => {
    const d = await live({ joined: true, refuse: "forbidden", copy: { leads: { a: { company: "Acme", stage: "New" } } } }).read();
    expect([d.kind, d.items, d.empty?.text]).toEqual(["empty", undefined, "The team's leads are not shared with you. Open Crm to add your own."]);
    expect(JSON.stringify(d)).not.toContain("Acme");
    // Their own are still there, as in the app.
    const own = await live({ joined: true, refuse: "forbidden", mine: LEADS, copy: { leads: { t: { company: "Team lead", stage: "New" } } } }).read();
    expect([own.value, own.items?.map((i) => i.title)]).toEqual([3, ["Cedar", "Acme", "Dune"]]);
    const never = await live({ refuse: "forbidden" }).read();
    expect(never.empty?.text).toBe("The team's leads are not shared with you. Open Crm to add your own.");
  });
  it("a time a teammate wrote in another time zone is that moment on this person's clock", async () => {
    const at = new Date(2027, 2, 10, 16, 0), away = new Date(at.getTime() + (at.getTimezoneOffset() + 330) * 60_000), two = (n: number) => String(n).padStart(2, "0");
    const theirs = `${away.getFullYear()}-${two(away.getMonth() + 1)}-${two(away.getDate())}T${two(away.getHours())}:${two(away.getMinutes())}`;
    const d = await live({ joined: true, team: { calls: { c: { who: "Jo", starts: theirs, "~at:starts": `${theirs}+05:30` } } } }).read("calls:next");
    expect(d.items?.map((i) => i.subtitle)).toEqual([expect.stringMatching(/^Today, 4:00\sPM$/)]);
  });
  it("records somebody stopped sharing are out of sight here too, with nobody opening the app", async () => {
    const team: Rows = { leads: { t: { company: "Team lead", stage: "New", createdAt: 5 } } };
    for (const joined of [true, false]) {
      expect(lines(await live({ team, joined }).read())).toEqual([["Team lead", "", "New", ""]]);
      expect((await live({ team, joined, stopped: true }).read()).empty?.text).toBe("No leads yet. Open Crm to add one.");
    }
    const mine = await live({ team, joined: true, stopped: true, mine: LEADS, copy: team }).read();
    expect(mine.items?.map((x) => x.title)).not.toContain("Team lead");
    expect(mine.value).toBe(3);
  });
  it("someone new to the app who is offline is not told that there is nothing: it cannot be known", async () => {
    expect((await live({ refuse: "offline" }).read()).empty?.text).toBe("Crm cannot reach your workspace right now.");
    // Nothing was ever shared, or there is no workspace: there is nothing to wait for.
    for (const w of [{ refuse: "not_found" }, {}]) expect((await live(w).read()).empty?.text).toBe("No leads yet. Open Crm to add one.");
    // What they keep themselves shows without a connection.
    const own = await live({ refuse: "offline", mine: LEADS }).read();
    expect([own.value, own.footer]).toEqual([3, undefined]);
  });
});
