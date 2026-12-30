// The first page of an app a team shares: what is this person's own, over all the app's tables, with what waits on them first.
// Mini draws it into any app whose records are shared and in which something names them; the app's own page, with everyone's
// records and its saved views, is one press away (docs/design/builder-app-yours.md). It lists only records the page already has.
//
// Two functions, serialised into the page with `toString()` (records.ts `recordBootSource`): neither may reference anything outside
// its own body. `yourRecords` decides what is whose and when it is due, from the tables' declaration; `yourPage` draws it.
// Pure: no DOM at module level, no Preact.
import { QUICK_CSS } from "./quickActs";
import type { AppRecord, recordTools, TableField, TableSpec } from "./records";
import { type Say, saidIn, sayerSource } from "./say";
import { statesIn, yoursWords } from "./yoursWords";

/** One record that is this person's, or that they asked for. */
export interface Yours {
  table: TableSpec;
  r: AppRecord;
  title: string;
  /** `own`: this person's to look after, with nothing to finish and no day. */
  group: "answer" | "late" | "soon" | "rest" | "own" | "asked";
  /** The day it is due, as the record has it, or "". */
  due: string;
  /** What is known of it beside its name, in words. */
  more: string[];
}

/** What `yourPage` works on: a part of what the Records window gets (records.ts), and the page's own ways. */
export interface YoursIo {
  tables: TableSpec[];
  tools: ReturnType<typeof recordTools>;
  /** The page's own records, never samples or examples. */
  rows(table: string): AppRecord[];
  /** Null while the records are private. */
  shared(): boolean;
  people(): { name: string; me: boolean }[];
  /** An approval of this record waits for this person's answer. */
  asks(table: string, id: string): boolean;
  /** Opens one as Mini's search does: where the app shows it, else in Mini's own window. */
  open(table: string, id: string): void;
  onChange(fn: () => void): void;
  /** What one press does with a record, as buttons (quickActs.ts). */
  quick(t: TableSpec, r: AppRecord): HTMLElement;
  /** Kept with the app's settings on this device: "all" for who starts with everyone's. */
  start: { get(): string | null; set(v: string): void };
}

/** The page as the rest of Mini's parts know it. */
export interface YoursPage {
  /** Something of the app itself is to be seen, as a record that Mini opened. Gives the way back, for when the app shows nothing. */
  leave(): () => void;
  /** The app has a record on screen, or none any more: from one that was pressed here, the way back leads here. */
  viewing(on: boolean): void;
}

/**
 * Whose a record is, whether it is finished and when it is due, from the names and types of its fields. `states`: the words for a status
 * in the app's language, by the English one (yoursWords.ts `statesIn`), or null in an English app. `reads` reads a word of another language as the English one, for a build (quickTongue.ts).
 */
export function yourRecords(tools: ReturnType<typeof recordTools>, say: Say = ((text: string, ...put: unknown[]) => text.replace(/\{(\d)\}/g, (_, i) => String(put[Number(i)]))) as Say, states: Record<string, string[]> | null = null, reads?: (s: string) => string | undefined) {
  const split = (s: string) => reads?.(s) ?? s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();
  // A word as it is compared: a vowel mark, an accent that some leave out and a letter that is written two ways make no other word of it.
  const key = (s: string) => s.normalize("NFKC").replace(/[\u064B-\u065F\u0640]/g, "").replace(/[أإآ]/g, "ا").toLowerCase().replace(/\u0307/g, "").replace(/ё/g, "е").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  const meant = new Map(Object.entries(states ?? {}).flatMap(([en, own]) => own.map((w) => [key(w), en] as const)));
  /** A status in the words of the rules below, whichever language it is in. */
  const state = (s: string) => meant.get(key(s)) ?? split(s);
  const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`;
  const plain = (v: unknown) => (typeof v === "string" ? v.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase() : "");
  /** A word of a choice, with what it was called before a person gave it another one: "Wrapped up" is still "Done". */
  const called = (word: string, f: Pick<TableField, "was"> = {}): string[] => [word, ...Object.entries(f.was ?? {}).flatMap(([old, now]) => (now === word ? [old] : []))];
  const says = (what: RegExp, word: string, f?: Pick<TableField, "was">): boolean => called(word, f).some((w) => what.test(state(w)));
  // The person who wants it, not the one who does it.
  const ASKED = /\b(?:(?:asked|requested|reported|raised|submitted|ordered|suggested|proposed) by|who (?:asks|asked|needs it|wants it)|requester|reporter|requestor|submitter|asker)\b|^from\b/;
  // Who is to say yes or no.
  const ANSWERS = /\b(?:approver|reviewer|approves|reviews|approval by|to approve|to review|decides|sign ?off by|signs off|says? (?:yes|if))\b/;
  const CHECKS = /\b(?:checker|checks|to check|checked by)\b/;
  // Where a status says when it is their turn, nothing waits for them before or after.
  const TURN = /^(?:to|in|for|under|needs?(?: an?)?|(?:waiting|waits) for(?: an?)?|awaiting|ready (?:for|to)) (?:check|checking|review|approve|approval|sign off|second look)$/;
  // Who only wants to hear of it, or liked it.
  const LOOKS = /\b(?:watch(?:ers?|ing)|followers?|cc|informed|seen by|read by|likes?|liked by|votes?|voters?|interested)\b/;
  // Something that already happened to it. "Taken by" and "assigned to" say who has it now.
  const HAPPENED = /\b(?:added|created|made|written|logged|entered|updated|changed|edited|approved|reviewed|decided|declined|rejected|signed|closed|ended|completed|done|finished|solved|resolved|answered|paid|received|returned|checked|cancell?ed|removed|sent|said) by\b|\b(?:last|previous|former|old) |\bwho (?:said|says so|replied|wrote)\b|\btaken away\b/;
  // A name that is what the record is called: a loan is called after who has it, a person's own card is not a record of theirs.
  const WHO = /^(?:who|person|borrower|assignee|owner)$|\bby$/;
  const PEOPLE = /^(?:person|people|(?:team )?(?:members?|mates?)|teammates?|colleagues?|employees?|staff|volunteers?)$/;
  const STRONG = /\b(?:due|deadline|expires?|expiry|expiration|renews?|renewal|follow ?up|remind|reminder)\b/;
  const SOON = /\b(?:next|by|cancel|goes out|publish|deliver|delivery|target|ends?)\b/;
  const PAST = /\b(?:last|previous|created|added|bought|purchased|paid|received|returned|signed|sent|applied|decided|asked|requested|born|birth|birthday|met|started|began|from|since|until|closed|done|completed|finished|delivered|published|issued|joined|hired|made|updated|opened|reported|lent|borrowed|logged|spent)\b/;
  // The day of the thing itself: when it is past, the thing is over, not late.
  const EVENT = /\b(?:date|day|when|on|at|starts?|begins?)\b/;
  const STATUS = /^(?:status|state|stage|progress|step|column|decision|answer|outcome|result)$/;
  const OVER = /^(?:done|finished|over|completed?|closed|solved|resolved|fixed|answered|ready|agreed|decided|approved|signed off|accepted|granted|set up|paid|paid back|reimbursed|delivered|arrived|received|returned|taken away|shipped|published|live|launched|won|hired|cancell?ed|called off|archived|lost|rejected|declined|refused|denied|skipped|dropped|expired|retired|sold|left|past|go|no go|not now|said no|can t come|no longer (?:needed|used)|not needed)$/;
  // A yes is not the end while the same list goes on to one of these.
  const YES = /^(?:fixed|resolved|answered|ready|agreed|decided|approved|signed off|accepted|granted|paid|shipped|received|returned)$/;
  const END = /^(?:done|finished|completed?|closed|solved|set up|paid|paid back|reimbursed|delivered|arrived|received|returned|published|live|launched|hired)$/;
  const NO = /^(?:rejected|declined|refused|denied|sent back|no go|not now|said no)$/;
  // How things simply are.
  const STAYS = /^(?:has it|active|in use|works|current|running|ongoing)$/;
  // A box that says somebody or something is no longer there: until then it is looked after, and nothing to finish.
  const GONE = /^(?:left|retired|sold|archived|expired)$/;
  const isDay = (f: TableField) => f.type === "date" || f.type === "datetime";
  const named = (f: TableField) => `${split(f.name)}${f.label ? ` | ${split(f.label)}` : ""}`;

  /** Where the answer to a question is a record of its own, as it is where only the one who was asked may write it. */
  const reply = (t: TableSpec, all: TableSpec[]) => {
    for (const o of all) {
      // In another language the table still has an English name in the code.
      const to = /^(?:answer|reply|decision|verdict)$/.test(states ? split(o.name).replace(/ies$/, "y").replace(/s$/, "") : split(o.one)) && o.fields.find((f) => f.type === "link" && f.table === t.name);
      if (to) return { table: o.name, by: to.name };
    }
  };

  type Means = { who: { name: string; as: "does" | "answers" | "asked"; from?: string }[]; due: string; event: boolean; status: string[]; turns: boolean; ticks: string[]; days: string[] };
  /** What each table's fields mean, worked out once. */
  const known = new Map<TableSpec, Means>();
  const of = (t: TableSpec, all: TableSpec[]): Means => {
    const had = known.get(t);
    if (had) return had;
    const days = t.fields.filter(isDay);
    const last = days.find((f) => STRONG.test(named(f))) ?? days.find((f) => !PAST.test(named(f)) && SOON.test(named(f)));
    const due = last ?? days.find((f) => !PAST.test(named(f)) && EVENT.test(named(f)));
    const turns = t.fields.some((f) => f.type === "choice" && STATUS.test(split(f.name)) && !!f.options?.some((o) => says(TURN, o, f)));
    const who = t.fields.flatMap((f): Means["who"] => {
      const n = named(f), to = f.type === "link" ? all.find((o) => o.name === f.table && [o.one, o.many, ...(states ? [o.name] : [])].some((w) => PEOPLE.test(split(w)))) : undefined;
      if (f.works || !(to || f.type === "text" || f.type === "list" || f.type === "choice") || (f.name === t.title && !((due || reply(t, all)) && WHO.test(split(f.name))))) return [];
      const from = to ? { from: to.name } : {};
      if (ASKED.test(n)) return [{ name: f.name, as: "asked", ...from }];
      if (turns && CHECKS.test(n)) return [{ name: f.name, as: "answers", ...from }];
      if (HAPPENED.test(n) || LOOKS.test(n)) return [];
      return [{ name: f.name, as: ANSWERS.test(n) ? "answers" : "does", ...from }];
    });
    const status = t.fields.filter((f) => f.type === "choice" && STATUS.test(split(f.name)));
    const said = status.length ? status : t.fields.filter((f) => f.type === "choice" && f.options?.some((o) => says(OVER, o, f)));
    const at = {
      who,
      due: due?.name ?? "",
      event: !last,
      status: said.map((f) => f.name),
      turns,
      // "Paid" is not the end of an order that has a status of its own. "Done" is, also of an idea that somebody decided to build.
      ticks: t.fields.filter((f) => {
        const over = said.length ? /^(?:done|finished|completed?)$/ : OVER;
        return f.type === "yesno" && (over.test(split(f.name)) || (!!states && !!f.label && over.test(state(f.label))));
      }).map((f) => f.name),
      days: said.length ? [] : t.fields.filter((f) => { const n = split(f.name), day = n.replace(/ (?:date|day|on|at)$/, ""); return isDay(f) ? OVER.test(day) : f.type === "text" && (n === "stopped" || (n !== day && (day === "signed" || OVER.test(day)))); }).map((f) => f.name),
    };
    known.set(t, at);
    return at;
  };
  /** Whether a word of a choice ends it. */
  const ends = (word: string, f: Pick<TableField, "options" | "was"> = {}): boolean => called(word, f).some((as) => {
    const v = state(as), all = f.options ?? [];
    // What comes after it may have another word too: "Ready" is no end where "Published" is now called "On the site".
    return OVER.test(v) && !(YES.test(v) && all.slice(all.map(state).indexOf(state(word)) + 1).some((o) => says(END, o, f)));
  });
  const finished = (t: TableSpec, k: Means, r: AppRecord): boolean => {
    if (t.repeats && t.repeats.done.includes(r[t.repeats.status] as string)) return true;
    return k.ticks.some((f) => r[f] === true) || k.days.some((f) => !!r[f]) || k.status.some((f) => ends(String(r[f] ?? ""), t.fields.find((x) => x.name === f)));
  };
  /** Nobody has said yes or no to it yet. */
  const open = (t: TableSpec, k: Means, r: AppRecord): boolean => k.status.some((f) => {
    const by = t.fields.find((x) => x.name === f), all = by?.options ?? [];
    return all.some((o) => says(NO, o, by)) && (!r[f] || state(String(r[f])) === state(all[0] ?? ""));
  });

  /** Whether a value names this person. "Priya" is Priya Nair as long as no other Priya is there. */
  const naming = (people: { name: string; me: boolean }[]) => {
    const mine = people.filter((p) => p.me).map((p) => plain(p.name)).filter(Boolean);
    const others = people.filter((p) => !p.me).map((p) => plain(p.name));
    const names = new Set(mine);
    for (const full of mine) {
      const first = full.split(" ")[0] ?? "";
      if (first.length > 1 && !others.some((o) => o.split(" ")[0] === first)) names.add(first);
    }
    const one = (v: string) => names.has(v) || mine.some((m) => !m.includes(" ") && v.startsWith(`${m} `) && !others.includes(v));
    return (v: unknown): boolean => (Array.isArray(v) ? v : typeof v === "string" && v.length < 200 ? [v, ...v.split(/\s*(?:[,;/&\n]|\band\b)\s*/i)] : []).some((x) => one(plain(x)));
  };

  const day0 = (v: string) => {
    const [y = 0, m = 0, d = 0] = v.slice(0, 10).split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(day0(v).getTime());
  /** Days from today: 0 today, -1 yesterday. */
  const away = (v: string, now: Date) => {
    const d = day0(v);
    return Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  };
  const when = (v: string, now: Date): string => {
    const n = away(v, now), d = day0(v);
    if (n < 0) return n === -1 ? say("1 day late") : n > -60 ? say("{0} days late", -n) : say("late since {0}", d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }));
    const time = v.length > 10 ? new Date(2000, 0, 1, Number(v.slice(11, 13)), Number(v.slice(14, 16))).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : "";
    const day = n === 0 ? say("Today") : n === 1 ? say("Tomorrow") : cap(d.toLocaleDateString(undefined, { ...(n < 7 ? { weekday: "long" } : { weekday: "short", day: "numeric", month: "short" }), ...(d.getFullYear() !== now.getFullYear() && n > 60 ? { year: "numeric" } : {}) }));
    return time ? say("{0} at {1}", day, time) : day;
  };

  /** Everything of this person's that is not finished, in the order it is to be read. */
  const list = (io: Pick<YoursIo, "tables" | "rows" | "people" | "asks">, now: Date): Yours[] => {
    const isMe = naming(io.people());
    const out: Yours[] = [];
    if (!io.people().some((p) => p.me && plain(p.name))) return out;
    const rows = new Map(io.tables.map((t) => [t.name, new Map(io.rows(t.name).map((r) => [r.id, r]))]));
    const tableOf = (name = "") => io.tables.find((t) => t.name === name);
    const titled = (name: string, id: unknown) => {
      const t = tableOf(name), r = rows.get(name)?.get(String(id));
      return t && r ? tools.title(t, r) : "";
    };
    for (const t of io.tables) {
      const k = of(t, io.tables);
      const names = (m: Means, r: AppRecord, from = t) => m.who.filter((f) => f.as !== "answers" || !m.turns || m.status.some((s) => says(TURN, String(r[s] ?? ""), from.fields.find((x) => x.name === s)))).filter((f) => isMe(f.from ? titled(f.from, r[f.name]) : r[f.name])).map((f) => f.as);
      const link = t.fields.find((f) => f.type === "link" && f.table && !k.who.some((w) => w.name === f.name));
      const over = tableOf(link?.table), above = over ? of(over, io.tables) : null;
      const said = k.who.some((f) => f.as === "answers") ? reply(t, io.tables) : undefined;
      const replied = new Set(said ? [...(rows.get(said.table)?.values() ?? [])].map((a) => a[said.by]) : []);
      const ends = !!said || k.status.length + k.ticks.length + k.days.length > 0;
      for (const r of rows.get(t.name)?.values() ?? []) {
        if (r.demo || tools.old(r)) continue;
        const asks = io.asks(t.name, r.id);
        if (!asks && (finished(t, k, r) || replied.has(r.id))) continue;
        const as = names(k, r);
        const up = over && link ? rows.get(over.name)?.get(String(r[link.name])) : undefined;
        // A yes to a draft of something that was stopped, or signed, waits for nobody.
        const top = over && up ? over.fields.find((f) => f.type === "link" && f.table) : undefined, topOf = tableOf(top?.table), whole = topOf && top && up ? rows.get(topOf.name)?.get(String(up[top.name])) : undefined;
        if (said && ((above && over && up && finished(over, above, up)) || (topOf && whole && finished(topOf, of(topOf, io.tables), whole)))) continue;
        // A purchase is answered by who says yes to its budget.
        const answers = ends && (as.includes("answers") || (open(t, k, r) && !k.who.some((f) => f.as === "answers") && !!up && !!above && names(above, up, over).includes("answers")));
        // Whoever added a request asked for it, when the box for that was left empty.
        const asking = k.who.filter((f) => f.as === "asked");
        const asked = as.includes("asked") || (asking.length > 0 && r.mine === true && asking.every((f) => tools.blank(r[f.name])));
        const own = asks || answers || as.includes("answers") || as.includes("does");
        if (!own && !asked) continue;
        // Who helps on a day has that day from what they help with.
        const v = k.due ? r[k.due] : above?.event && up ? up[above.due] : "";
        const event = k.due ? k.event : true;
        let due = isDate(v) ? v : "";
        const n = due ? away(due, now) : 0;
        if (due && n < 0 && event && !asks && !answers) {
          // A shift that was. A project that began, or a visit nobody has filled in, is still there.
          if (!k.status.length && !k.ticks.length && (v as string).length > 10) continue;
          if (!ends && !/\bstarts?\b/.test(split(k.due))) continue;
          if (/\b(?:starts?|begins?)\b/.test(split(k.due))) due = "";
        }
        const stays = k.status.some((f) => says(STAYS, String(r[f] ?? ""), t.fields.find((x) => x.name === f)));
        const task = ends && !(k.ticks.length > 0 && !k.days.length && k.ticks.every((f) => GONE.test(split(f))));
        const group = asks || answers ? "answer" : !own ? "asked" : due && n < 0 ? "late" : due && n < 7 ? "soon" : due || (task && !stays) ? "rest" : "own";
        const parent = up && over ? tools.title(over, up) : "";
        const name = tools.title(t, r), mine = parent && isMe(name), about = said && mine && topOf && whole ? tools.title(topOf, whole) : "";
        const at = k.status.map((f) => r[f]).find((s) => typeof s === "string" && s);
        out.push({
          table: t, r, group, due,
          title: (mine ? about || parent : name) || cap(say("{0} without a name", t.one)),
          more: [mine ? "" : parent, about ? parent : "", typeof at === "string" ? at : ""].filter(Boolean),
        });
      }
    }
    const order = ["answer", "late", "soon", "rest", "own", "asked"];
    // What has no day comes after what has one, the oldest first.
    return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || Number(!a.due) - Number(!b.due) || a.due.localeCompare(b.due) || a.r.createdAt - b.r.createdAt);
  };
  /** Whether a record says of itself that it is over: what the Records window offers to archive (docs/design/builder-app-archive.md). */
  const over = (t: TableSpec, all: TableSpec[], r: AppRecord): boolean => finished(t, of(t, all), r);
  return { list, when, away, of, over, split, says: Object.assign(says, { ends, YES, NO, STAYS }) };
}

const CSS = [
  ":host{all:initial;display:block;flex:none;width:100%;grid-column:1/-1;min-width:0}",
  "@media print{:host{display:none!important}}",
  "*{box-sizing:border-box}",
  "[hidden]{display:none!important}",
  ".all{display:grid;gap:var(--sp-4,16px);color:var(--text,inherit);font:400 var(--fs-body,calc(14px*var(--text-scale,1)))/1.5 var(--font,var(--font-ui,system-ui,sans-serif))}",
  "button{font:inherit;color:inherit;cursor:pointer}",
  "button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
  // As the app's own tabs, one step smaller: which records the page shows comes before which list.
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".pick{justify-self:start;display:flex;flex-wrap:wrap;max-width:100%;gap:2px;padding:4px;border-radius:min(var(--r-control,10px),14px);background:color-mix(in srgb,var(--text,CanvasText) 7%,transparent)}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".pick button{display:flex;align-items:center;gap:var(--sp-2,8px);min-height:32px;padding:0 14px;border:0;border-radius:min(calc(var(--r-control,10px) - 3px),11px);background:none;color:var(--muted,inherit);font-weight:550;white-space:nowrap}",
  ".pick button:hover{color:var(--text,inherit)}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".pick button[aria-pressed=true]{background:var(--soft-raised,var(--card,Canvas));color:var(--text,inherit);box-shadow:0 1px 3px color-mix(in srgb,var(--soft-shade,CanvasText) 18%,transparent)}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".n{min-width:20px;padding:0 6px;border-radius:999px;background:var(--accent-light,var(--accent-soft,transparent));color:var(--accent-deep,var(--text,inherit));font-size:calc(12px*var(--text-scale,1));font-weight:650;line-height:1.65;text-align:center;font-variant-numeric:tabular-nums}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".card{display:grid;gap:var(--sp-5,20px);padding:var(--panel-pad,20px);border:1px solid var(--border,transparent);border-radius:var(--r-panel,16px);background:var(--card,Canvas);box-shadow:0 1px 2px color-mix(in srgb,var(--soft-shade,CanvasText) 8%,transparent)}",
  "section{display:grid;gap:var(--sp-1,4px);min-width:0}",
  "h2{display:flex;align-items:baseline;gap:var(--sp-2,8px);margin:0;font-size:inherit;font-weight:650;outline:none}",
  "h2 span,.sub{color:var(--muted,inherit);font-weight:400}",
  "ul{display:grid;margin:0;padding:0;list-style:none}",
  "li{display:flex;align-items:center;gap:var(--sp-3,12px);min-width:0}",
  "li+li{border-top:1px solid var(--border,transparent)}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".row{display:flex;align-items:center;gap:var(--sp-3,12px);flex:1;min-width:0;min-height:52px;margin-inline:-8px;padding:8px;border:0;border-radius:10px;background:none;text-align:start}",
  ".row:hover{background:var(--accent-soft,color-mix(in srgb,currentColor 5%,transparent))}",
  ".what{flex:1;display:grid;min-width:0}",
  ".what b{font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".sub{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--fs-sm,calc(13px*var(--text-scale,1)))}",
  ".when{flex:none;color:var(--muted,inherit);font-size:var(--fs-sm,calc(13px*var(--text-scale,1)));font-variant-numeric:tabular-nums}",
  ".when[data-late]{color:var(--danger,inherit);font-weight:600}",
  ".when[data-now]{color:var(--text,inherit);font-weight:600}",
  ".row svg{flex:none;width:16px;height:16px;color:var(--muted,inherit)}",
  "li:has(>.mini-quick:not([hidden])) .row svg{display:none}",
  // style-ok: drawn inside the made app, in the kit's own sizes (kit.ts)
  ".more{justify-self:start;min-height:32px;margin-inline-start:-8px;padding:0 8px;border:0;border-radius:8px;background:none;color:var(--accent-deep,var(--accent,inherit));font-weight:550}",
  ".more:hover,.start:hover{text-decoration:underline}",
  ".none{display:grid;justify-items:center;gap:var(--sp-1,4px);padding:var(--sp-6,24px) 0;text-align:center}",
  ".none b{font-weight:650}",
  ".start{justify-self:start;min-height:28px;padding:0;border:0;background:none;color:var(--muted,inherit);font-size:var(--fs-sm,calc(13px*var(--text-scale,1)))}",
  // The name keeps its own line, whole; what is known of it goes below.
  "@media (max-width:440px){li{flex-wrap:wrap;gap:0}li>.row{flex-basis:100%}li>.mini-quick{padding-bottom:var(--sp-3,12px)}.row{flex-wrap:wrap;gap:0 var(--sp-3,12px)}.what{flex:1 1 calc(100% - 32px)}.what b{white-space:normal;overflow-wrap:anywhere}.row svg{order:1}.when{order:2;flex-basis:100%}}",
  "@media (pointer:coarse){.pick button,.more,.start{min-height:44px}}",
].join("");
/**
 * In the app's own page: while this person's own is on, what follows the line is away. The app's name and its main button, Mini's
 * other lines, its messages and its open windows stay.
 */
const PAGE_CSS = "[data-mini-yours=mine]~:not(script,style,dialog,[popover],[role=dialog],[role=status],[role=alert],[aria-live],[data-mini-toast],[data-mini-team],[data-mini-team-bar],[data-mini-samples]){display:none!important}";

/** What draws the page, as an expression for `recordBootSource`: `(io) => YoursPage`. `code`: the app's language (language.ts `wordsFor`). */
export const yoursSource = (code = ""): string =>
  `((say)=>(io)=>(${yourPage.toString()})(window,io,(${yourRecords.toString()})(io.tools,say,${JSON.stringify(statesIn(code))}),${JSON.stringify({ own: CSS + QUICK_CSS, page: PAGE_CSS }).replace(/</g, "\\u003c")},say))(${sayerSource(saidIn(yoursWords, code))})`;

export function yourPage(win: Window, io: YoursIo, records: ReturnType<typeof yourRecords>, css: { own: string; page: string }, say: Say): YoursPage {
  const doc = win.document;
  const NAMES = { answer: say("Waiting for your answer"), late: say("Late"), soon: say("Next 7 days"), rest: say("Later, or with no date"), own: say("You look after"), asked: say("You asked for") };
  const MOST = 8;
  /** Mini's own parts in the page. Put together here, so that a page without one of them does not hold its name. */
  const MINI = ["samples", "records", "reports", "jobs", "toast"].map((x) => `[data-mini-${x}]`).join();
  let host: HTMLElement | null = null;
  let box: HTMLElement;
  let mine: Yours[] = [];
  /** Which page is up. `pressed`: the app shows a record that was pressed here. */
  let on = false;
  let pressed: { key: string; seen: boolean } | null = null;
  let begun = false;
  let first: ReturnType<typeof setTimeout> | undefined;
  const open = new Set<string>();
  /** The tour of the app (tour.ts) shows the app's own page. `back`: this one comes up once it is over. */
  let tour = false;
  let back = false;

  const el = (tag: string, cls = "", ...inside: (Node | string)[]): HTMLElement => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    e.append(...inside);
    return e;
  };
  const button = (cls: string, key: string, run: () => void, ...inside: (Node | string)[]) => {
    const b = el("button", cls, ...inside);
    b.setAttribute("type", "button");
    b.setAttribute("data-k", key);
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      run();
    });
    return b;
  };
  const waits = (y: Yours) => y.group !== "asked" && y.group !== "own";

  /** Where the line goes: after the app's name and Mini's line about who sees the records. Null when the page has no such place. */
  const spot = (): { parent: Element; after: Element | null } | null => {
    const skip = (c: Element) => c === host || c.matches(`script,style,template,dialog,[hidden],${MINI},mini-record`);
    let at: Element = doc.querySelector(".page") ?? doc.body;
    const head = doc.querySelector("[data-mini-team]:not(:empty),[data-mini-team-bar]") ?? at.querySelector("h1");
    for (let deep = 0; deep < 5; deep++) {
      const all = Array.from(at.children).filter((c) => !skip(c));
      const last = all.filter((c) => c.contains(head) || c.matches("h1,header,[data-mini-team],[data-mini-team-bar]") || (c.querySelector("h1") && !c.querySelector("section,ul,ol,table,[role=list]"))).pop();
      const rest = last ? all.slice(all.indexOf(last) + 1) : all;
      // One box around everything: the place is inside it.
      if (rest.length === 0 && last && last.children.length > 1 && !last.matches("h1,header,[data-mini-team-bar]")) {
        at = last;
        continue;
      }
      return rest.length > 0 ? { parent: at, after: last ?? null } : null;
    }
    return null;
  };
  const place = () => {
    if (!host) return;
    const to = spot();
    if (!to) return host.remove();
    let before = to.after ? to.after.nextElementSibling : to.parent.firstElementChild;
    while (before && before !== host && before.matches("[data-mini-samples]")) before = before.nextElementSibling;
    if (before !== host) to.parent.insertBefore(host, before);
  };

  const row = (y: Yours) => {
    const now = new Date();
    const key = `${y.table.name}/${y.r.id}`;
    const sub = [...(io.tables.length > 1 ? [`${y.table.one.charAt(0).toUpperCase()}${y.table.one.slice(1)}`] : []), ...y.more].join(" · ");
    const n = y.due ? records.away(y.due, now) : 9;
    const when = el("span", "when", y.due ? records.when(y.due, now) : "");
    if (y.due && n < 0) when.setAttribute("data-late", "");
    if (y.due && n === 0) when.setAttribute("data-now", "");
    const arrow = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2.5", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) arrow.setAttribute(k, v);
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", doc.documentElement.dir === "rtl" ? "M15 5l-7 7 7 7" : "M9 5l7 7-7 7");
    arrow.append(path);
    return el("li", "", button("row", key, () => {
      pressed = { key, seen: false };
      io.open(y.table.name, y.r.id);
    }, el("span", "what", el("b", "", y.title), ...(sub ? [el("span", "sub", sub)] : [])), ...(y.due ? [when] : []), arrow), ...(io.asks(y.table.name, y.r.id) ? [] : [io.quick(y.table, y.r)]));
  };
  const draw = () => {
    if (!host) return;
    const work = mine.filter(waits).length;
    const was = doc.activeElement === host ? host.shadowRoot?.activeElement?.getAttribute("data-k") : null;
    const tab = (name: string, key: string, to: boolean, n = 0) => {
      const b = button("", key, () => turn(to, true), name, ...(n > 0 ? [el("span", "n", String(n))] : []));
      b.setAttribute("aria-pressed", String(on === to));
      if (n > 0) b.setAttribute("aria-label", `${name}, ${n}`);
      return b;
    };
    const pick = el("div", "pick", tab(say("Yours"), "mine", true, work), tab(say("Everyone's"), "all", false));
    pick.setAttribute("role", "group");
    pick.setAttribute("aria-label", say("Whose records to show"));
    const parts: Node[] = [pick];
    if (on) {
      const groups = (Object.keys(NAMES) as (keyof typeof NAMES)[]).flatMap((g) => {
        const all = mine.filter((y) => y.group === g);
        if (all.length === 0) return [];
        const shown = open.has(g) ? all : all.slice(0, MOST);
        const head = el("h2", "", NAMES[g], el("span", "", String(all.length)));
        head.id = `g-${g}`;
        const part = el("section", "", head, el("ul", "", ...shown.map(row)), ...(shown.length < all.length ? [button("more", `more ${g}`, () => {
          open.add(g);
          draw();
        }, say("Show all {0}", all.length))] : []));
        part.setAttribute("aria-labelledby", head.id);
        return [part];
      });
      const none = () => {
        const t = io.tables[0];
        return el("div", "none", el("b", "", say("Nothing waits for you")), el("span", "sub", t ? say("What has your name on it shows up here. Everyone's {0} are one press away.", t.many) : ""));
      };
      parts.push(el("div", "card", ...(work === 0 ? [none()] : []), ...groups));
      const all = io.start.get() === "all";
      parts.push(button("start", "start", () => {
        io.start.set(all ? "" : "all");
        draw();
      }, say(all ? "Open this app with yours first" : "Open this app with everyone's first")));
    }
    box.replaceChildren(...parts);
    if (was) (Array.from(box.querySelectorAll<HTMLElement>("[data-k]")).find((b) => b.getAttribute("data-k") === was))?.focus({ preventScroll: true });
  };
  const turn = (to: boolean, byHand = false) => {
    if (byHand) {
      pressed = null;
      back = false;
    }
    if (on === to) return;
    on = to;
    host?.setAttribute("data-mini-yours", on ? "mine" : "all");
    draw();
    // Lists that measure themselves were away until now.
    if (!on) win.dispatchEvent(new (win as Window & typeof globalThis).Event("resize"));
  };
  /** A window of the app's own that can be seen: a form opened from its main button needs nothing from below. */
  const over = () => Array.from(doc.querySelectorAll<HTMLElement>("dialog[open],[role=dialog],[popover]")).some((d) => d.getClientRects().length > 0);

  const look = () => {
    mine = io.shared() ? records.list(io, new Date()) : [];
    // Once something was here it stays while it is looked at, so finishing the last one does not take the page away.
    if (mine.length === 0 && !(host && on && io.shared())) {
      on = false;
      host?.remove();
      host = null;
      if (!io.shared()) begun = false;
      // The shared records may still be on their way. After that the page the person is reading does not turn by itself.
      else if (!begun) first ??= setTimeout(() => { begun = true; }, 10_000);
      return;
    }
    if (!host) {
      host = doc.createElement("div");
      host.setAttribute("data-mini-yours", "all");
      const shadow = host.attachShadow({ mode: "open" });
      const style = doc.createElement("style");
      style.textContent = css.own;
      box = el("div", "all");
      shadow.append(style, box);
      if (!doc.querySelector("[data-mini-yours-style]")) {
        const page = doc.createElement("style");
        page.setAttribute("data-mini-yours-style", "");
        page.textContent = css.page;
        doc.head.append(page);
      }
    }
    // The app opens with what waits for this person. Later it does not turn by itself: something came in while they were reading.
    if (!begun) {
      begun = true;
      clearTimeout(first);
      on = !pressed && io.start.get() !== "all" && mine.some(waits);
      if (tour) {
        back = on;
        on = false;
      }
      host.setAttribute("data-mini-yours", on ? "mine" : "all");
    }
    draw();
    place();
  };

  let due = false;
  const start = () => {
    // In a language without a list nobody can tell which records are finished, so such an app opens as it is.
    if (!say.other && /^(?!en\b)./i.test(doc.documentElement.lang)) return;
    look();
    // Going through thousands of records takes a moment, so a change is on the screen before the count follows, and many at once count as one.
    let soon = false;
    io.onChange(() => {
      if (!begun) return look();
      if (soon) return;
      soon = true;
      setTimeout(() => {
        soon = false;
        look();
      }, 50);
    });
    doc.addEventListener("mini-tour", (e) => {
      tour = (e as CustomEvent).detail === true;
      if (tour) {
        back = on;
        turn(false);
      } else if (back && host) turn(true);
      if (!tour) back = false;
    });
    for (const e of ["pointerdown", "keydown", "wheel"]) doc.addEventListener(e, () => { if (io.shared()) begun = true; }, { capture: true, passive: true });
    // An app that draws its page again takes the line out with it.
    new (win as Window & typeof globalThis).MutationObserver(() => {
      if (due || !host) return;
      due = true;
      setTimeout(() => {
        due = false;
        place();
      }, 30);
    }).observe(doc.body, { childList: true, subtree: true });
    // The app's own button, like New task, may open something further down: then that is what the person wants to see.
    // Asked on the way down: the app's own way back, pressed over there, has already led here when the click comes up again.
    let here = false;
    // So is whether it was one of Mini's: pressed, Manage in the team's line is gone from the page when the click comes up.
    doc.addEventListener("click", (e) => {
      const b = (e.target as Element | null)?.closest?.("button,a,[role=button]");
      here = on && !!b && !b.closest(`[data-mini-team-bar],${MINI},[role=status],dialog,[role=dialog],[popover]`);
    }, true);
    doc.addEventListener("click", () => {
      if (!here || !on) return;
      setTimeout(() => {
        if (on && !over()) turn(false, true);
      }, 60);
    });
    // Another day began while it was open: what was due tomorrow is due today.
    doc.addEventListener("visibilitychange", () => {
      if (!doc.hidden) look();
    });
  };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
  else setTimeout(start, 0);

  return {
    leave() {
      const was = on;
      begun = true;
      turn(false);
      return () => {
        if (was && host) turn(true);
      };
    },
    viewing(there) {
      if (there) {
        begun = true;
        if (pressed) pressed.seen = true;
        if (on) turn(false);
        return;
      }
      if (!pressed?.seen) return;
      const { key } = pressed;
      pressed = null;
      if (!host) return;
      turn(true);
      Array.from(box.querySelectorAll<HTMLElement>("[data-k]")).find((b) => b.getAttribute("data-k") === key)?.focus();
    },
  };
}
