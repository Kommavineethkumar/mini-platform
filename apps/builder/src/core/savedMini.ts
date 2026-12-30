// The records of an app in the person's Mini, for Saved data (core/savedData.ts). Builder has no way into another app's storage and
// takes none: it reads and changes them through the actions the app itself offers (records.ts `recordManifestActions`: list, add,
// change, remove, bring in many), so Mini's rules, its approvals and its activity log apply to each call, and the app's own checks to
// each value. Pure: no DOM, no Preact.
import { ARCHIVED, isArchived } from "@mini/types/archivedRecords";
import { IMPORT_ROWS } from "./app/bring";
import { type AppRecord, type Move, RECORD_LIMITS, recordActionIds, type TableSpec } from "./app/records";
import { namespaceOf } from "./app/surfaces";
import { type Applied, changedFields, fitMoves, isCut, nameOf, nothing, tools } from "./savedData";

export type Call = (action: string, input: unknown) => Promise<unknown>;

/** Up to this many are looked up one by one before a change; for more the whole list is read again. */
const FEW = 12;
const AT_ONCE = 4;
/** One call, under what an action takes. */
const PART_MAX = 700_000;

/** A record of another app as an action takes it: its ref with its name behind it, or the name alone. */
const otherSaid = (v: unknown) => (v && typeof v === "object" ? `${(v as { ref?: string }).ref ?? ""} ${(v as { name?: string }).name ?? ""}`.trim() : v);
/** What a record has beside its fields that belongs to it: its number, that it is archived, its place, a pin, the steps that are done. */
const beside = (r: AppRecord) => Object.fromEntries(Object.entries(r).filter(([k, v]) => v && (k === ARCHIVED ? isArchived(r) : /^~:(?:no|at|pin|s\..{1,60})$/.test(k))));
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : "Mini did not answer.");
async function each<T>(list: readonly T[], run: (x: T) => Promise<void>): Promise<void> {
  let at = 0;
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, list.length) }, async () => { while (at < list.length) await run(list[at++] as T); }));
}

export class MiniData {
  /** Said when the app shares its records with the workspace: they are read here, and changed in the app. */
  shared = "";
  constructor(private call: Call, private appId: string, readonly tables: readonly TableSpec[]) {}

  private ids(table: string) { return recordActionIds(namespaceOf(this.appId), table); }

  /** What the list action answers with, as a record: the names of linked records are left out. */
  private record(t: TableSpec, item: unknown): AppRecord | null {
    if (!item || typeof item !== "object") return null;
    const given = item as Record<string, unknown>;
    const out: Record<string, unknown> = { id: given.id, createdAt: given.createdAt, updatedAt: given.updatedAt };
    // What stands beside the fields goes along: a number, and that it is archived.
    const no = t.fields.find((f) => f.works?.op === "numbered");
    if (no && typeof given[no.name] === "string" && given[no.name]) out[tools.noMark] = given[no.name];
    if (given.archived === true && !t.fields.some((f) => f.name === "archived")) out[ARCHIVED] = { at: Number(given.updatedAt) || 0, by: "" };
    for (const f of t.fields) if (!f.works && given[f.name] !== undefined) out[f.name] = f.type === "record" && given[`${f.name}Ref`] ? { ref: given[`${f.name}Ref`], name: given[f.name] } : given[f.name];
    return tools.read(t, out);
  }

  /** One page of a table's records: enough to see how it is used. */
  async first(t: TableSpec): Promise<AppRecord[]> {
    const answer = (await this.call(this.ids(t.name).list, { limit: RECORD_LIMITS.pageMax, skip: 0 })) as { items?: unknown } | null;
    return (Array.isArray(answer?.items) ? answer.items : []).flatMap((item) => this.record(t, item) ?? []);
  }

  /** Every record of a table, as many at a time as the app gives, oldest first. One made before it gave more at once gives 200. */
  async load(t: TableSpec, part?: (rows: AppRecord[], total: number) => void, live: () => boolean = () => true): Promise<AppRecord[]> {
    const rows = new Map<string, AppRecord>();
    for (let skip = 0; live(); ) {
      // The archived ones too: this is what the app has, and what a copy, an export and a look at what is there already are made from.
      const answer = (await this.call(this.ids(t.name).list, { limit: RECORD_LIMITS.rows, skip, [ARCHIVED]: true, "~:many": true })) as { items?: unknown; total?: unknown; note?: unknown } | null;
      const items = Array.isArray(answer?.items) ? answer.items : [];
      // A note may be about something else, as that archived ones are left out.
      if (skip === 0) this.shared = typeof answer?.note === "string" && / shared with /.test(answer.note) ? answer.note : "";
      for (const item of items) { const r = this.record(t, item); if (r) rows.set(r.id, r); }
      skip += items.length;
      const total = typeof answer?.total === "number" ? answer.total : skip;
      part?.([...rows.values()], total);
      if (items.length === 0 || skip >= total) break;
    }
    return [...rows.values()].sort(tools.order);
  }

  /** One record as it is now, with its whole text. Undefined: it is gone. */
  async one(t: TableSpec, id: string): Promise<AppRecord | undefined> {
    try {
      const answer = (await this.call(this.ids(t.name).list, { id })) as { items?: unknown[] } | null;
      const r = this.record(t, answer?.items?.[0]);
      return r?.id === id ? r : undefined;
    } catch (e) {
      if (/^There is no /.test(said(e))) return undefined;
      throw e;
    }
  }

  /** The records the moves are about, as they are now. */
  private async fresh(moves: readonly Move[]): Promise<Map<string, AppRecord>> {
    const now = new Map<string, AppRecord>();
    for (const t of this.tables) {
      const mine = moves.filter((m) => m.table === t.name && m.from);
      const put = (r: AppRecord | undefined) => { if (r) now.set(`${t.name}:${r.id}`, r); };
      if (mine.length <= FEW) { await each(mine, async (m) => put(await this.one(t, m.from?.id ?? ""))); continue; }
      for (const r of await this.load(t)) put(r);
      // Undo needs the whole of a long text that the list cut short.
      const cut = mine.filter((m) => { const r = now.get(`${t.name}:${m.from?.id}`); return r && isCut(t, r) && (!m.to || changedFields(t, m).some((f) => f.type === "long")); });
      await each(cut, async (m) => put(await this.one(t, m.from?.id ?? "")));
    }
    return now;
  }

  /** Makes the moves through the app's actions. What it answers says what was really done, also when it broke off. */
  async apply(moves: readonly Move[], step: (done: number, of: number) => void = () => {}): Promise<Applied> {
    const done = nothing();
    const now = await this.fresh(moves);
    const fit = fitMoves(this.tables, moves, (table, id) => now.get(`${table}:${id}`));
    done.left.push(...fit.left);
    let n = 0;
    const tick = (k = 1) => { n += k; step(n, fit.moves.length); };
    const id = (v: unknown) => (typeof v === "string" ? done.ids.get(v) ?? v : v);
    /** The fields as the actions take them: links to what got another id on the way are put right. */
    const values = (t: TableSpec, r: AppRecord, only?: readonly string[]) =>
      Object.fromEntries(t.fields.flatMap((f) => (f.works || f.type === "file" || (only ? !only.includes(f.name) : tools.blank(r[f.name])) ? [] : [[f.name, f.type === "link" ? id(r[f.name]) : f.type === "record" ? otherSaid(r[f.name]) : r[f.name]]])));
    try {
      const adds = fit.moves.filter((m) => !m.from && m.to);
      // A list goes in before the ones that link to it.
      const names = new Set(adds.map((m) => m.table));
      const order: TableSpec[] = [];
      const visit = (t: TableSpec, over: ReadonlySet<string>) => {
        if (order.includes(t) || over.has(t.name)) return;
        for (const f of t.fields) { const to = f.type === "link" ? this.tables.find((x) => x.name === f.table) : undefined; if (to) visit(to, new Set([...over, t.name])); }
        order.push(t);
      };
      for (const t of this.tables) visit(t, new Set());
      for (const t of order) if (names.has(t.name)) await this.add(t, adds.filter((m) => m.table === t.name), values, done, tick);

      const edits = fit.moves.filter((m) => m.from && m.to);
      for (const t of this.tables) await this.change(t, edits.filter((m) => m.table === t.name), values, done, tick);

      const gone = fit.moves.filter((m) => m.from && !m.to);
      await each(gone, async (m) => {
        const t = this.tables.find((x) => x.name === m.table) as TableSpec;
        const r = m.from as AppRecord;
        // Its file cannot be put back from here, so it is not deleted from here.
        if (t.fields.some((f) => f.type === "file" && !tools.blank(r[f.name]))) { done.left.push({ name: nameOf(t, r), message: "has a file in it. Delete it in the app." }); tick(); return; }
        try { await this.call(this.ids(t.name).remove, { id: r.id }); done.moves.push(m); }
        catch (e) { this.refused(e, nameOf(t, r), done); }
        tick();
      });
    } catch (e) { done.broke = said(e); }
    return done;
  }

  /** The app would not take one: it is said, and the rest goes on. Anything else (no rule for it, no answer) ends the act. */
  private refused(e: unknown, name: string, done: Applied) {
    const code = (e as { code?: unknown } | null)?.code;
    if (code !== undefined && code !== "worker_error" && code !== "invalid_input") throw e;
    done.left.push({ name, message: said(e) });
  }

  private async add(t: TableSpec, adds: Move[], values: (t: TableSpec, r: AppRecord) => Record<string, unknown>, done: Applied, tick: (k?: number) => void, bare = false) {
    for (let at = 0; at < adds.length; ) {
      const part: Move[] = [];
      const records: Record<string, unknown>[] = [];
      let size = 0;
      while (at < adds.length && part.length < IMPORT_ROWS && (size < PART_MAX || part.length === 0)) {
        const m = adds[at++] as Move;
        const v = { ...values(t, m.to as AppRecord), ...(bare ? {} : beside(m.to as AppRecord)) };
        size += JSON.stringify(v).length;
        part.push(m);
        records.push(v);
      }
      // With a name of its own a part goes in once, and its records get ids that are known: Undo finds them by those.
      // One with something beside its fields goes in as a record of a copy does, which the app takes that from (records.ts, import).
      const once = `${records.some((v) => Object.keys(v).some((k) => k.startsWith("~:"))) ? "copy" : "saved"}-${tools.id()}`;
      const answer = (await this.call(this.ids(t.name).import, { records, once })) as { problems?: { row?: unknown; message?: unknown }[] } | null;
      const odd = new Map((Array.isArray(answer?.problems) ? answer.problems : []).map((p) => [Number(p.row), String(p.message ?? "It did not fit.")]));
      const plainly: Move[] = [];
      part.forEach((m, i) => {
        const r = m.to as AppRecord;
        const why = odd.get(i + 1);
        // The app in Mini was made before it took a number: then the record goes in without.
        if (!bare && why?.startsWith('There is no "~:')) { plainly.push(m); return; }
        if (why !== undefined) { done.left.push({ name: nameOf(t, r), message: why }); return; }
        const id = `${once}-${i + 1}`;
        done.ids.set(r.id, id);
        done.moves.push({ table: t.name, from: null, to: { ...r, ...Object.fromEntries(t.fields.filter((f) => f.type === "link" && r[f.name]).map((f) => [f.name, done.ids.get(String(r[f.name])) ?? r[f.name]])), id } });
      });
      tick(part.length - plainly.length);
      if (plainly.length > 0) await this.add(t, plainly, values, done, tick, true);
    }
  }

  private async change(t: TableSpec, all: Move[], values: (t: TableSpec, r: AppRecord, only?: readonly string[]) => Record<string, unknown>, done: Applied, tick: (k?: number) => void) {
    // For each change the app reads its whole table, so many go in one call. An app that was made before it took them so gets them one by one.
    const edits = all.length > FEW ? await this.changeMany(t, all, values, done, tick) : all;
    await each(edits, async (m) => {
      const from = m.from as AppRecord, to = m.to as AppRecord;
      const fields = changedFields(t, m).filter((f) => f.type !== "file");
      const name = nameOf(t, to);
      try {
        const patch = values(t, to, fields.map((f) => f.name));
        const empty = fields.filter((f) => tools.blank(patch[f.name]) && ["number", "date", "datetime"].includes(f.type));
        for (const f of fields) if (tools.blank(patch[f.name]) && (f.type === "link" || f.type === "record")) patch[f.name] = "";
        for (const f of empty) delete patch[f.name];
        // The app's change action takes no empty number or date. Its import does, for the one record of a name. It goes first: when it
        // cannot, nothing of this record was written.
        if (empty.length > 0) await this.clear(t, from, empty.map((f) => f.name));
        if (Object.keys(patch).length > 0) await this.call(this.ids(t.name).update, { id: from.id, ...patch });
        done.moves.push({ table: t.name, from, to });
      } catch (e) { this.refused(e, name, done); }
      tick();
    });
  }

  /** Changes many records by their id, a part at a time. Answers the ones the app does not take that way. */
  private async changeMany(t: TableSpec, edits: Move[], values: (t: TableSpec, r: AppRecord, only?: readonly string[]) => Record<string, unknown>, done: Applied, tick: (k?: number) => void): Promise<Move[]> {
    for (let at = 0; at < edits.length; ) {
      const from = at, records: Record<string, unknown>[] = [];
      for (let size = 0; at < edits.length && at - from < IMPORT_ROWS && (size < PART_MAX || at === from); at++) {
        const m = edits[at] as Move, to = m.to as AppRecord, fields = changedFields(t, m).filter((f) => f.type !== "file").map((f) => f.name);
        // What is empty now is said as nothing: a field that is left out stays as it is.
        const row = { id: to.id, ...Object.fromEntries(Object.entries(values(t, to, fields)).map(([k, v]) => [k, tools.blank(v) ? null : v])) };
        size += JSON.stringify(row).length;
        records.push(row);
      }
      const answer = (await this.call(this.ids(t.name).import, { records })) as { problems?: { row?: unknown; message?: unknown }[] } | null;
      const odd = new Map((Array.isArray(answer?.problems) ? answer.problems : []).map((p) => [Number(p.row), String(p.message ?? "It did not fit.")]));
      if ([...odd.values()].some((why) => why.startsWith('There is no "id"'))) return edits.slice(from);
      for (const [i, m] of edits.slice(from, at).entries()) {
        const why = odd.get(i + 1);
        if (why === undefined) done.moves.push(m);
        else done.left.push({ name: nameOf(t, m.to as AppRecord), message: why });
      }
      tick(at - from);
    }
    return [];
  }

  private async clear(t: TableSpec, r: AppRecord, fields: string[]) {
    const by = t.fields.find((f) => f.name === t.title);
    const no = new Error(`The ${tools.or(fields.map((n) => tools.say(t.fields.find((f) => f.name === n) ?? n)))} can only be emptied in the app itself.`);
    if (!by || by.works || !["text", "email", "url"].includes(by.type) || tools.blank(r[by.name])) throw no;
    const answer = (await this.call(this.ids(t.name).import, { records: [{ [by.name]: r[by.name], ...Object.fromEntries(fields.map((n) => [n, null])) }], match: by.name })) as { updated?: unknown; problems?: unknown[] } | null;
    if (answer?.updated !== 1) throw no;
  }
}
