// Sample records in a made app (docs/design/builder-samples.md): the person fills the app with made-up records to see how it looks
// when it is in use, sees at all times which ones they are, and clears them in one press.
//
// They are never among the person's own. All of them are kept under one key of their own (`SAMPLES_KEY`), on this device, also while
// the records are shared with a workspace. So whatever reads the records (the Agent, jobs, other apps, a spreadsheet, a teammate)
// does not meet them, and clearing them is one key that goes. In the page `mini.table` lists them beside the person's own with
// `demo: true`, as it does the app's examples.
//
// `sampleShelf` keeps them, `sampleMarks` shows which ones they are, both in the page. `sampleMaker` makes them up: from the examples
// the app itself gives, so they are about what the app is about. It costs no AI step. It goes with the Records window (records.js)
// and into Builder's preview. All three are serialised with `toString()`: none may reference anything outside its own body.
import type { SaveQueue } from "./saving";
import type { AppRecord, RecordsIo, recordTools, TableField, TableSpec } from "./records";

export const SAMPLES_KEY = "samples/v1";

/** What is under the key. */
export interface SampleState {
  v: 1;
  rows: Record<string, AppRecord[]>;
  /** The ids of those the person changed: clearing offers to keep them. */
  changed: string[];
  /** Builder's preview asks the page to fill itself once the app has given its examples. */
  ask?: true;
}

/** The seed of a preview that starts with sample records in it. */
const ASKED: SampleState = { v: 1, rows: {}, changed: [], ask: true };
export const samplesAsked = (): Record<string, SampleState> => ({ [SAMPLES_KEY]: { ...ASKED } });
/** The same, as the stage hands its seeds on. One object, so the preview is not built again at every draw. */
export const SAMPLES_ASKED: Record<string, string> = { [SAMPLES_KEY]: JSON.stringify(ASKED) };
/** How many sample records these saved things hold. */
export function samplesIn(kv: Readonly<Record<string, unknown>>): number {
  try {
    const at = kv[SAMPLES_KEY];
    const s = (typeof at === "string" ? JSON.parse(at) : at) as SampleState | undefined;
    return Object.values(s?.rows ?? {}).reduce((n, l) => n + l.length, 0);
  } catch {
    return 0;
  }
}

type Tools = ReturnType<typeof recordTools>;
type Host = { cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown> } | null;

/** The sample records of this page, and their one key. `tell` hears which table changed. */
export function sampleShelf(key: string, tables: TableSpec[], tools: Tools, queue: Pick<SaveQueue, "put" | "drop" | "has">, tell: (table: string) => void) {
  const rows = new Map(tables.map((t) => [t.name, new Map<string, AppRecord>()] as const));
  const changed = new Set<string>();
  let ask = false;
  const size = () => Array.from(rows.values()).reduce((n, m) => n + m.size, 0);
  const state = (): SampleState => ({ v: 1, rows: Object.fromEntries(Array.from(rows, ([name, m]) => [name, Array.from(m.values())] as const).filter(([, list]) => list.length > 0)), changed: Array.from(changed) });
  const lay = (s: unknown) => {
    const from = (s && typeof s === "object" ? s : {}) as Partial<SampleState>;
    ask = from.ask === true;
    changed.clear();
    for (const t of tables) {
      const own = rows.get(t.name) as Map<string, AppRecord>;
      own.clear();
      const list = from.rows?.[t.name];
      for (const saved of Array.isArray(list) ? list : []) {
        const r = tools.read(t, saved);
        if (r) own.set(r.id, { ...r, demo: true } as AppRecord);
      }
      for (const id of Array.isArray(from.changed) ? from.changed : []) if (own.has(id)) changed.add(id);
    }
  };
  const keep = () => {
    ask = false;
    if (size() > 0) queue.put(key, state());
    else queue.drop(key);
  };
  const set = (s: SampleState | null) => {
    lay(s);
    keep();
    for (const t of tables) tell(t.name);
  };
  return {
    size,
    state,
    set,
    asked: () => ask,
    of: (table: string) => rows.get(table) ?? new Map<string, AppRecord>(),
    changed: () => tables.flatMap((t) => Array.from(rows.get(t.name)?.values() ?? []).filter((r) => changed.has(r.id)).map((r) => [t, r] as const)),
    put: (table: string, r: AppRecord, byPerson = true) => {
      rows.get(table)?.set(r.id, { ...r, demo: true } as AppRecord);
      if (byPerson) changed.add(r.id);
      keep();
      tell(table);
    },
    drop: (table: string, id: string) => {
      if (!rows.get(table)?.delete(id)) return;
      changed.delete(id);
      keep();
      tell(table);
    },
    /** What is kept, as it is now. False: it could not be read, and nothing is shown. */
    read: async (host: Host) => {
      const res = (await host?.cap("storage.kv", "getMany", { keys: [key] })) as { values?: Record<string, unknown> } | null;
      if (queue.has(key)) return;
      lay(res?.values?.[key]);
    },
  };
}
export type SampleShelf = ReturnType<typeof sampleShelf>;

/**
 * Makes sample records for every table. What the app gives as examples comes first; more of them are put together from the words
 * and numbers in those, so a list of plants is not filled with invoices. A name is only made up where it is plain what a name is
 * (a person, a company); a table with no examples gets "Sample plant 1". Each one is checked by the app's own rules.
 */
export function sampleMaker(tools: Tools) {
  const FIRST = ["Maya", "Tom", "Aisha", "Jonas", "Priya", "Lucas", "Elena", "Sam", "Noor", "Oliver", "Hana", "Diego", "Freya", "Ravi", "Clara", "Ben"];
  const LAST = ["Fischer", "Okafor", "Lind", "Sharma", "Moreau", "Reyes", "Novak", "Carter", "Haddad", "Bauer", "Sato", "Costa", "Berg"];
  const FIRMS = ["Northwind", "Bluebird", "Harbor", "Cedar", "Lantern", "Fieldstone", "Orchard", "Summit", "Riverside", "Copper", "Maple"];
  const KINDS = ["Studio", "Foods", "Logistics", "Partners", "Design", "Supply", "Clinic", "Books", "Travel"];
  const CITIES = ["Lisbon", "Bruges", "Porto", "Leeds", "Oslo", "Pune", "Kyoto", "Austin"];
  const DAY = 86_400_000;
  const at = <T,>(list: readonly T[], i: number): T => list[((i % list.length) + list.length) % list.length] as T;
  const two = (n: number) => String(n).padStart(2, "0");
  const dayOf = (ms: number) => {
    const d = new Date(ms);
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  };
  const words = (f: TableField, t: TableSpec) => `${f.name} ${f.label ?? ""} ${f.name === t.title ? `${t.one} ${t.many}` : ""}`.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  const PERSON = /\b(?:person|people|owner|assignee|assigned|contact|author|who|member|guest|student|patient|employee|teacher|coach|driver|volunteer|candidate|applicant|friend|child|by)s?\b/;
  const FIRM = /\b(?:compan(?:y|ies)|client|customer|vendor|supplier|firm|organi[sz]ation|business|lead|account)s?\b/;
  const isPerson = (f: TableField, t: TableSpec) => f.type === "text" && (PERSON.test(words(f, t)) || /\b(?:first|last|full) name\b/.test(words(f, t)));
  const isFirm = (f: TableField, t: TableSpec) => f.type === "text" && FIRM.test(words(f, t)) && !PERSON.test(words(f, t));
  /** Tables in the order they can be filled: one that links to another comes after it. */
  const inOrder = (tables: TableSpec[]) => {
    const out: TableSpec[] = [];
    let left = tables.slice();
    while (left.length > 0) {
      const waits = (t: TableSpec, all: boolean) => t.fields.some((f) => f.type === "link" && (all || f.required) && f.table !== t.name && left.some((o) => o.name === f.table));
      const next = left.find((t) => !waits(t, true)) ?? left.find((t) => !waits(t, false)) ?? (left[0] as TableSpec);
      out.push(next);
      left = left.filter((t) => t !== next);
    }
    return out;
  };

  return (tables: TableSpec[], starts: (table: string) => readonly unknown[], own: (table: string) => Iterable<AppRecord>, now = Date.now()): Record<string, AppRecord[]> => {
    const made = new Map(tables.map((t) => [t.name, new Map<string, AppRecord>()] as const));
    const rowsOf = (name: string) => tools.over(made.get(name) ?? new Map<string, AppRecord>());
    /** An example names another by an id of its own making. Every sample gets a new one, so it is never taken for a real record. */
    const ids = new Map<string, string>();
    for (const t of inOrder(tables)) {
      const mine = made.get(t.name) as Map<string, AppRecord>;
      const plain = t.fields.filter((f) => !f.works && f.type !== "file" && f.type !== "record");
      const given = starts(t.name).filter((g): g is Record<string, unknown> => !!g && typeof g === "object");
      const linkedTo = tables.some((o) => o.name !== t.name && o.fields.some((f) => f.type === "link" && f.table === t.name));
      const titled = t.fields.find((f) => f.name === t.title);
      const taken = new Set<string>();
      const low = (v: unknown) => String(v).trim().toLowerCase();
      // A sample is told from the person's own by its name, so it never takes one of theirs.
      for (const r of own(t.name)) taken.add(low(r[t.title]));
      const held = new Map(plain.filter((f) => f.unique).map((f) => [f.name, new Set(Array.from(own(t.name), (r) => low(r[f.name])))] as const));
      const pool = new Map(plain.map((f) => [f.name, given.map((g) => g[f.name]).filter((v) => !tools.blank(v))] as const));
      const add = (fields: Record<string, unknown>, from?: unknown): boolean => {
        for (const [name, had] of held) if (!tools.blank(fields[name]) && had.has(low(fields[name]))) return false;
        const id = `s${tools.id()}`;
        try {
          const n = mine.size;
          // The newest last, over the past weeks: an app that counts by week has something to show.
          const when = now - Math.max(1, 26 - n * 2) * DAY - n * 60_000;
          const r = { ...tools.make(tables, t, fields, null, rowsOf), id, demo: true, createdAt: when + n, updatedAt: when + n } as AppRecord;
          mine.set(id, r);
        } catch {
          return false;
        }
        if (typeof from === "string" && from) ids.set(`${t.name}/${from}`, id);
        for (const [name, had] of held) if (!tools.blank(fields[name])) had.add(low(fields[name]));
        return true;
      };
      for (const g of given) {
        const fields: Record<string, unknown> = {};
        for (const f of plain) {
          if (g[f.name] === undefined) continue;
          fields[f.name] = f.type === "link" ? (ids.get(`${f.table}/${String(g[f.name])}`) ?? null) : g[f.name];
        }
        if (titled?.type === "text" && taken.has(low(fields[t.title]))) continue;
        taken.add(low(fields[t.title]));
        add(fields, g.id);
      }

      /** Whether another record of this table can be made without making a name up that means nothing. */
      const names = titled ? (pool.get(titled.name) ?? []).map(low) : [];
      const again = names.length > 0 && new Set(names).size < names.length;
      const free = !titled || titled.type !== "text" || isPerson(titled, t) || isFirm(titled, t) || again;
      const want = linkedTo ? 6 : 14;
      const most = free ? want : given.length === 0 ? (linkedTo ? 3 : 6) : mine.size;
      const day0 = (v: unknown) => Date.parse(`${String(v).slice(0, 10)}T12:00`);
      const dates = plain.filter((f) => f.type === "date" || f.type === "datetime");
      const named = (f: TableField) => f.name === t.title;
      // A customer who has a company beside the name is a person.
      const person = plain.find((f) => isPerson(f, t)) ?? (titled && isFirm(titled, t) && plain.some((f) => !named(f) && isFirm(f, t)) ? titled : undefined);
      /** A number made up here, inside what the app says fits: a rating of 1 to 5 is no 11. */
      const fit = (f: TableField, n: number) => {
        let [low_, high] = [Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY];
        for (const { op, to } of f.rules?.all ?? []) {
          if (!("number" in to)) continue;
          if (op[0] === ">") low_ = Math.max(low_, to.number + (op === ">" ? 1 : 0));
          else high = Math.min(high, to.number - (op === "<" ? 1 : 0));
        }
        if (n >= low_ && n <= high) return n;
        return Number.isFinite(high - low_) && high > low_ ? low_ + (Math.round(Math.abs(n)) % (Math.floor(high - low_) + 1)) : Math.min(high, Math.max(low_, n));
      };
      /** `g`: the example this one is made after, so what belongs together stays together: coffee stays cheap, and an end is after its start. */
      const value = (f: TableField, i: number, g: Record<string, unknown> | undefined): unknown => {
        const seen = pool.get(f.name) ?? [];
        const w = words(f, t);
        const like = g?.[f.name];
        const has = !tools.blank(like);
        switch (f.type) {
          case "choice": return again && has ? like : at(f.options ?? [""], i);
          case "yesno": return again && has ? like : i % 3 === 0;
          case "link": {
            const there = Array.from(made.get(f.table ?? "")?.keys() ?? []);
            const same = has ? ids.get(`${f.table}/${String(like)}`) : undefined;
            if (again && same) return same;
            return there.length > 0 && (f.required || i % 5 !== 4) ? at(there, i * 3 + 1) : null;
          }
          case "number": {
            const nums = seen.map(Number).filter(Number.isFinite);
            if (nums.length > 0 && !f.unique) {
              const least = Math.min(...nums);
              const most_ = Math.max(...nums);
              const step = [50, 5, 1, 0.5, 0.25].find((n) => nums.every((v) => v % n === 0)) ?? 0.01;
              const near = has ? Number(like) * (0.8 + ((i * 37) % 45) / 100) : least + (most_ - least) * (((i * 37) % 100) / 100);
              return fit(f, Number((Math.round(Math.min(most_, Math.max(least, near)) / step) * step).toFixed(2)));
            }
            return fit(f, f.unique ? 1001 + i : /price|amount|cost|value|total|budget|salary|fee/.test(w) ? 20 + ((i * 137) % 480) : /percent|progress/.test(w) ? (i * 37) % 101 : /score|rating|stars/.test(w) ? 1 + (i % 5) : 1 + ((i * 7) % 12));
          }
          case "date":
          case "datetime": {
            if (seen.length > 0 && !has) return undefined;
            const there = dates.flatMap((d) => (pool.get(d.name) ?? []).map(day0)).filter(Number.isFinite);
            // A birthday stays years ago; a thing that was, or that is to come, stays on its side of today.
            const far = seen.length > 0 && seen.every((v) => Math.abs(day0(v) - now) > 400 * DAY);
            const past = there.length > 0 && there.every((d) => d <= now + DAY / 2);
            const ahead = there.length > 0 && there.every((d) => d >= now - DAY);
            const shift = far ? (i * 97) % 700 : past ? -1 - ((i * 5) % 24) : ahead ? 1 + ((i * 5) % 24) : ((i * 11) % 31) - 12;
            const day = dayOf(has ? day0(like) + shift * DAY : now + (shift + dates.indexOf(f) * 3) * DAY);
            return f.type === "date" ? day : `${day}T${has ? String(like).slice(11, 16) || "09:00" : `${two(8 + (i % 10))}:${i % 2 ? "30" : "00"}`}`;
          }
          case "email": return `${at(FIRST, i)}.${at(LAST, i * 7)}@example.com`.toLowerCase();
          case "url": return has && !f.unique ? like : "";
          case "list": return has ? like : [];
          case "text":
            if (f === person || isPerson(f, t)) return `${at(FIRST, i)} ${at(LAST, i * 7)}`;
            if (isFirm(f, t)) return `${at(FIRMS, i)} ${at(KINDS, i * 5)}`;
            if (/phone|mobile|\btel\b/.test(w)) return `555 01${two((i * 7) % 100)}`;
            if (seen.length > 0 && !f.unique) return has ? like : "";
            if (/city|town|place|where|location/.test(w)) return at(CITIES, i);
            if (/sku|code|serial|number|\bno\b/.test(w)) return `S-${1001 + i}`;
            return named(f) || f.required || f.unique ? `Sample ${named(f) ? t.one : tools.say(f)} ${mine.size + 1}` : "";
          // The same long note under every other record reads as a mistake.
          case "long": return "";
          default: return undefined;
        }
      };
      // A step a person has once in the examples, they have once here: only what repeats there under the same links repeats.
      const links = plain.filter((f) => f.type === "link");
      const beside = (r: Record<string, unknown>) => `${low(r[t.title])}/${links.map((f) => String(r[f.name] ?? "")).join("/")}`;
      const twins = new Set(Array.from(mine.values(), beside));
      const once = again && links.length > 0 && twins.size === mine.size;
      for (let i = given.length, tries = 0; mine.size < most && tries < 60; i++, tries++) {
        const fields: Record<string, unknown> = {};
        const g = given.length > 0 ? at(given, i) : undefined;
        for (const f of plain) {
          const v = value(f, i, g);
          if (!tools.blank(v)) fields[f.name] = v;
        }
        // The person's email is their name's, not somebody else's.
        const mail = plain.find((f) => f.type === "email" && !f.unique);
        if (person && mail && fields[person.name]) fields[mail.name] = `${String(fields[person.name]).toLowerCase().replace(/\s+/g, ".")}@example.com`;
        if (titled?.type === "text" && !again) {
          if (taken.has(low(fields[t.title]))) continue;
          taken.add(low(fields[t.title]));
        }
        if (once) {
          if (twins.has(beside(fields))) continue;
          twins.add(beside(fields));
        }
        add(fields);
      }
    }
    return Object.fromEntries(Array.from(made, ([name, m]) => [name, Array.from(m.values())] as const));
  };
}

// ---- which ones they are -----------------------------------------------------------------------------

const LINE_CSS = [
  ":host{all:initial;display:block;flex:none}",
  "@media print{:host{display:none!important}}",
  "*{box-sizing:border-box}",
  "[hidden]{display:none!important}",
  ":focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}",
  ".line{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1,4px) var(--sp-3,12px);padding:var(--sp-15,6px) var(--sp-3,12px);border:1px dashed var(--border-strong,var(--border,currentColor));border-radius:var(--r-lg,8px);color:var(--text,inherit);font:400 var(--fs-body,calc(13px*var(--text-scale,1)))/1.5 var(--font-ui,system-ui,sans-serif);font-variant-numeric:tabular-nums}",
  "p{flex:1 1 180px;margin:0}",
  ".acts{display:flex;flex-wrap:wrap;gap:var(--sp-1,4px)}",
  "button{min-height:28px;padding:0 var(--sp-2,8px);border:1px solid var(--border-strong,var(--border,currentColor));border-radius:var(--r-md,6px);background:var(--card,transparent);color:inherit;font:inherit;font-weight:500;cursor:pointer}",
  "button:hover{background:var(--accent-soft,transparent)}",
  "@media (pointer:coarse){button{min-height:44px}}",
].join("");
/** In the app's own page: the word beside a sample's name. The app's examples have a line of their own, which is not true of these. */
const MARK_CSS = [
  '[data-mini-made="after"]::after,[data-mini-made="under"]::after,[data-mini-made="before"]::before{content:"Sample";display:inline-block;padding:0 var(--sp-15,6px);border:1px dashed var(--border-strong,var(--border,currentColor));border-radius:var(--r-full,999px);background:var(--card,transparent);color:var(--muted,inherit);font:500 calc(11px*var(--text-scale,1))/1.45 var(--font-ui,system-ui,sans-serif);letter-spacing:0;text-transform:none;text-decoration:none;white-space:nowrap;vertical-align:middle}',
  '[data-mini-made="after"]::after{margin-inline-start:var(--sp-15,6px)}[data-mini-made="before"]::before{margin-inline-end:var(--sp-15,6px)}[data-mini-made="under"]::after{display:table;margin-block:var(--sp-05,2px)}',
  "html[data-mini-samples-on] :is(#examples,.examples){display:none!important}",
].join("");

/** What shows the samples, as an expression for `recordBootSource`. */
export const sampleMarksSource = (): string => `(io)=>(${sampleMarks.toString()})(window,io,${JSON.stringify({ line: LINE_CSS, mark: MARK_CSS }).replace(/</g, "\\u003c")})`;

function sampleMarks(win: Window, io: RecordsIo, css: { line: string; mark: string }) {
  const doc = win.document;
  const s = io.samples;
  let host: HTMLElement | null = null;
  let words: HTMLElement;
  let acts: HTMLElement;
  /** What the line shows: how many there are, whether to keep some, or that they went. */
  let stage: "count" | "keep" | "gone" = "count";
  let back: (() => void) | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let due = false;
  let watching = false;

  const button = (text: string, run: () => void) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.textContent = text;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      run();
      // The button that was pressed is gone: the keyboard stays in the line.
      acts.querySelector("button")?.focus({ preventScroll: true });
    });
    return b;
  };
  const clear = (keep: boolean) => {
    back = s.clear(keep);
    stage = "gone";
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      stage = "count";
      back = null;
      draw();
    }, 15_000);
    draw();
  };
  const line = () => {
    const n = s.count();
    const mine = s.changed();
    if (stage === "keep" && mine === 0) stage = "count";
    if (stage === "gone" && n > 0) stage = "count";
    const with_ = io.sharing();
    if (stage === "gone") {
      words.textContent = "The samples are cleared.";
      acts.replaceChildren(button("Undo", () => {
        stage = "count";
        back?.();
        back = null;
        draw();
      }));
    } else if (stage === "keep") {
      words.textContent = `You changed ${mine} of the samples. Keep ${mine === 1 ? "it" : "them"} as your own?${with_ ? ` ${with_.readers} then sees ${mine === 1 ? "it" : "them"}.` : ""}`;
      acts.replaceChildren(button(`Keep ${mine}, clear the rest`, () => clear(true)), button("Clear all", () => clear(false)), button("Cancel", () => {
        stage = "count";
        draw();
      }));
    } else {
      words.textContent = `${n} sample ${n === 1 ? "record" : "records"}, made up and only for you to see.`;
      acts.replaceChildren(button("Clear samples", () => {
        if (mine > 0 && !with_?.problem) {
          stage = "keep";
          draw();
        } else clear(false);
      }));
    }
  };
  const place = () => {
    if (!host) return;
    const page = doc.querySelector(".page") ?? doc.body;
    if (host.parentNode === page) return;
    const first = Array.from(page.children).find((c) => !c.shadowRoot && !c.matches("[data-mini-team-bar],script,style"));
    page.insertBefore(host, first ?? null);
  };

  /** Puts the word beside each sample's name, wherever the app shows it. */
  const mark = () => {
    const ids = new Set<string>();
    const mine = new Set<string>();
    const names = new Map<string, string>();
    for (const t of io.tables) for (const r of s.rows(t.name)) {
      ids.add(r.id);
      const name = io.tools.title(t, r);
      if (name) names.set(name, r.id);
    }
    if (ids.size > 0)
      for (const t of io.tables) for (const r of io.rows(t.name)) {
        mine.add(r.id);
        // Named like one of the person's own: without an id beside it there is no telling which one it is.
        names.delete(io.tools.title(t, r));
      }
    const ROW = "li,tr,article,[role=listitem],[role=row],[role=option],[data-id],.card,.item,.row,.tile,h1";
    const next = new Set<HTMLElement>();
    const rows = new Set<Element>();
    if (ids.size > 0) {
      const walk = doc.createTreeWalker(doc.body, 4);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const text = (n.nodeValue ?? "").trim();
        const el = n.parentElement;
        if (!text || !el || el.closest("script,style,select,textarea,svg,title,datalist,[data-mini-samples]")) continue;
        const near = el.closest("[data-id]");
        const id = near?.getAttribute("data-id") ?? "";
        if (mine.has(id)) continue;
        const row = ids.has(id) ? near : el.closest(ROW);
        if (!row || rows.has(row) || !names.has(text)) continue;
        rows.add(row);
        next.add(el);
      }
      // A row that says whose it is and shows its name in another way: the word goes to its first words.
      for (const row of Array.from(doc.querySelectorAll("[data-id]"))) {
        if (!ids.has(row.getAttribute("data-id") ?? "") || rows.has(row) || Array.from(rows).some((r) => r.contains(row) || row.contains(r))) continue;
        const inside = doc.createTreeWalker(row, 4);
        for (let n = inside.nextNode(); n; n = inside.nextNode())
          if ((n.nodeValue ?? "").trim() && n.parentElement && !n.parentElement.closest("svg,select,[aria-hidden=true]")) {
            next.add(n.parentElement);
            break;
          }
      }
    }
    for (const el of Array.from(doc.querySelectorAll<HTMLElement>("[data-mini-made]"))) if (!next.has(el)) el.removeAttribute("data-mini-made");
    const fresh = Array.from(next).filter((el) => !el.hasAttribute("data-mini-made"));
    for (const el of fresh) el.setAttribute("data-mini-made", "after");
    // A name that is cut off would cut the word off too: then it goes first.
    const cut = fresh.filter((el) => el.scrollWidth > el.clientWidth + 1 && win.getComputedStyle(el).overflow !== "visible");
    // In a narrow card it would land on the next line anyway, pushed in.
    const thin = fresh.filter((el) => !cut.includes(el) && el.clientWidth > 0 && el.clientWidth < 160 && el.clientHeight > 30);
    for (const el of cut) el.setAttribute("data-mini-made", "before");
    for (const el of thin) el.setAttribute("data-mini-made", "under");
  };

  const draw = () => {
    due = false;
    const on = s.count() > 0;
    doc.documentElement.toggleAttribute("data-mini-samples-on", on);
    if (!on && stage !== "gone") {
      host?.remove();
      if (host) mark();
      host = null;
      return;
    }
    if (!host) {
      host = doc.createElement("div");
      host.setAttribute("data-mini-samples", "");
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `<style>${css.line}</style><div class="line" role="group" aria-label="Sample records"><p role="status"></p><div class="acts"></div></div>`;
      words = shadow.querySelector("p") as HTMLElement;
      acts = shadow.querySelector(".acts") as HTMLElement;
      const style = doc.createElement("style");
      style.setAttribute("data-mini-samples-style", "");
      style.textContent = css.mark;
      if (!doc.querySelector("[data-mini-samples-style]")) doc.head.append(style);
    }
    line();
    place();
    mark();
    if (watching) return;
    watching = true;
    // An app that draws its page again takes the line and the words out with it.
    new (win as Window & typeof globalThis).MutationObserver(() => {
      if (due || !host) return;
      due = true;
      setTimeout(() => {
        due = false;
        place();
        mark();
      }, 30);
    }).observe(doc.body, { childList: true, subtree: true, characterData: true });
  };
  const start = () => {
    draw();
    io.onChange(draw);
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
  else setTimeout(start, 0);
}

/** For Builder's preview, in place of the Records window: fills the app at the start where that was asked for. */
export const samplesAtStartSource = (): string => `(io)=>{if(io.samples.asked())setTimeout(()=>{if(io.samples.asked())io.samples.fill((${sampleMaker.toString()})(io.tools)(io.tables,io.samples.starts,io.rows))},0)}`;
