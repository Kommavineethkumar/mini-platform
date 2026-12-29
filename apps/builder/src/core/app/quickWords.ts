// One typed line as a record of a table: "Ana Ruiz, call Friday, Talking" is a customer with a date and a stage
// (docs/design/builder-quick-add.md). Plain rules, no model: the first piece names the record, every other piece goes to the
// field it is a value of, and what fits none is kept as notes or stays in the name. Nothing that was typed is dropped without a
// trace: `said` is shown before anything is added (launch.ts), so a wrong guess is seen, never found later.
//
// `quickWords` is serialised into worker.js with `toString()`, so it may reference nothing outside its own body.
// Pure: no DOM, no Preact. What is typed is the person's or a page's they copied from: it only ever becomes plain values.
import type { recordTools, TableField, TableSpec } from "./records";

export interface QuickAsk {
  /** The app's name, which may stand in front ("add to customer list: ..."). */
  app: string;
  now: Date;
  /** The names of the records a link field can point at. */
  names(table: string): string[];
}

export interface QuickRead {
  /** What the add action is given. */
  values: Record<string, unknown>;
  /** What names the record, as a person reads it; "" where records go by no words of their own (a visit by its result). */
  name: string;
  /** Every field with its value, but the name, in words, in the order they were typed. */
  said: { label: string; value: string }[];
  /** Fields that must be given and were not: the form is opened for these. */
  missing: TableField[];
  /** The line says where it goes: the app by its name, or one of its records by what they are called. */
  named: boolean;
  /** A piece is a value that only a table like this has, or all of several found their field. Without `named`, what an app may offer itself for. */
  fits: boolean;
  /** How many pieces found a field by what they are. */
  matched: number;
}

export function quickWords(tools: ReturnType<typeof recordTools>) {
  const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
  const LONG_MONTHS = "January February March April May June July August September October November December".split(" ");
  const DAYS = "sunday monday tuesday wednesday thursday friday saturday".split(" ");
  const MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
  const DAY = "(sun|mon|tue|wed|thu|fri|sat)[a-z]*";
  /** Words that only say that a date follows: they go with it. */
  const LEADS = new Set("call contact ring phone due follow up followup by on for at from until till next again back remind me deadline date is the".split(" "));
  /** After a comma these belong to the name before it: "Birch, Inc.", "Ruiz, Jr." */
  const TAILS = /^(?:inc|ltd|llc|llp|plc|gmbh|corp|co|s\.?a|s\.?r\.?l|b\.?v|jr|sr|ii|iii|iv|ph\.?\s?d|m\.?d|esq)\.?$/i;
  const NOTES = /note|comment|about|detail|remark|description/;
  const CALLS = /\b(?:call|contact|ring|phone|follow)/, CALLED = /call|contact|follow|next/;
  const PHONES = /phone|mobile|\btel|\bcell\b|whatsapp|\bfax\b/;
  const MONEY = /price|amount|value|cost|budget|rate|total|\bfee\b|paid|worth|salary/;
  /** A date of these is one that was: "3 Jan" is the last one, not the next. */
  const PAST = /birth|\bborn\b|since|bought|purchased|started|joined|visited|\bmet\b|applied|added|\blast\b|received|raised|reported|logged/;
  const SITE = /^(?:https?:\/\/[^\s]+|(?:www\.[a-z0-9-]+|[a-z0-9-]+)(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|dev|app|co|uk|de|fr|es|it|nl|eu|ai|me|info|example)(?:\/[^\s]*)?)$/i;
  const MAIL = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;

  const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  const esc = (s: string) => s.trim().replace(/[.*+?^${}()|[\]\\/]/g, "\\$&").replace(/\s+/g, "\\s+");
  const two = (n: number) => String(n).padStart(2, "0");
  const isoOf = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
  const real = (y: number, m: number, d: number): Date | null => {
    const at = new Date(y, m, d);
    return at.getFullYear() === y && at.getMonth() === m && at.getDate() === d ? at : null;
  };

  /** All of `words` as a day, and a time where one is said; null when it is anything else. "3/4/2027" is two days, so it is none. */
  const when = (words: string, now: Date, past: boolean): { day: string; time: string } | null => {
    let s = fold(words).replace(/^(?:on|by|due|for|until|till|from)\s+/, "");
    let time = "";
    const t = /^(.*?)(?:\s+at|,)?\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?$/.exec(s) ?? /^(\d{4}-\d{2}-\d{2})t(\d{2}):(\d{2})$/.exec(s);
    if (t?.[1] && (t[3] || t[4] || /\sat\s+\d+$/.test(s))) {
      let h = Number(t[2]);
      if (t[4] && (h < 1 || h > 12)) return null;
      if (t[4]) h = (h % 12) + (t[4] === "pm" ? 12 : 0);
      if (h > 23 || Number(t[3] ?? 0) > 59) return null;
      time = `${two(h)}:${t[3] ?? "00"}`;
      s = t[1].trim();
    }
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const plus = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
    const out = (d: Date | null) => (d ? { day: isoOf(d), time } : null);
    if (s === "today" || s === "tonight") return out(today);
    if (s === "tomorrow" || s === "tmrw") return out(plus(1));
    if (s === "yesterday") return out(plus(-1));
    if (s === "day after tomorrow" || s === "the day after tomorrow") return out(plus(2));
    if (s === "next week") return out(plus((8 - today.getDay()) % 7 || 7));
    if (s === "next month") return out(new Date(today.getFullYear(), today.getMonth() + 1, 1));
    const ago = /^(?:in\s+)?(\d{1,3}|a|an|one|two|three)\s+(day|week|month)s?(\s+ago|\s+from now)?$/.exec(s);
    if (ago && (/^in\s/.test(s) || ago[3])) {
      const n = (({ a: 1, an: 1, one: 1, two: 2, three: 3 }) as Record<string, number>)[String(ago[1])] ?? Number(ago[1]);
      const by = ago[3]?.trim() === "ago" ? -n : n;
      if (ago[2] !== "month") return out(plus(ago[2] === "week" ? by * 7 : by));
      // The 31st in a month of 30 days is its last day.
      const last = new Date(today.getFullYear(), today.getMonth() + by + 1, 0);
      return out(new Date(last.getFullYear(), last.getMonth(), Math.min(today.getDate(), last.getDate())));
    }
    const week = new RegExp(`^(?:(last|this|next|coming)\\s+)?${DAY}$`).exec(s);
    if (week && (DAYS.some((d) => d === s.split(" ").pop()) || /^(?:sun|mon|tues?|wed|thu|thurs?|fri|sat)$/.test(s.split(" ").pop() ?? ""))) {
      const ahead = (DAYS.findIndex((d) => d.startsWith(String(week[2]))) - today.getDay() + 7) % 7;
      if (week[1] === "last") return out(plus(ahead - 7));
      return out(plus(week[1] === "next" && ahead === 0 ? 7 : ahead));
    }
    const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
    if (iso) return out(real(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3])));
    const num = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(s);
    if (num) {
      const a = Number(num[1]), b = Number(num[3]), y = Number(num[4]);
      if (num[2] === "." || a > 12 || a === b) return out(real(y, b - 1, a));
      return b > 12 ? out(real(y, a - 1, b)) : null;
    }
    const dm = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?:,?\\s+(\\d{4}))?$`).exec(s);
    const md = dm ? null : new RegExp(`^${MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`).exec(s);
    const word = dm ? dm[2] : md?.[1];
    if (!word || !LONG_MONTHS.some((m) => m.toLowerCase().startsWith(((dm ? s.replace(/^\S+\s+(?:of\s+)?/, "") : s).split(/[\s.]/)[0] ?? "").replace(/^sept$/, "sep")))) return null;
    const m = MONTHS.indexOf(word), d = Number(dm ? dm[1] : md?.[2]), y = dm ? dm[3] : md?.[3];
    if (y) return out(real(Number(y), m, d));
    // No year: the next time it comes, or for a day that was, the last. 29 February may be some years away.
    for (let n = 0; n < 9; n++) {
      const at = real(today.getFullYear() + (past ? -n : n), m, d);
      if (at && (past ? at <= today : at >= today)) return out(at);
    }
    return null;
  };

  const labels = (f: TableField) => Array.from(new Set([fold(tools.say(f)), tools.say(f).toLowerCase(), fold(tools.say(f.name))])).filter(Boolean);
  const nameOf = (f: TableField) => labels(f).join(" ");
  const amount = (s: string): number | undefined => {
    const n = s.trim().replace(/^([-+]?)\s*[$€£₹]\s*/, "$1").replace(/\s*(?:[$€£₹]|usd|eur|gbp|inr|dollars|euros|pounds)$/i, "");
    return /^[-+]?(?:\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.\d{1,6})?$/.test(n) ? Number(n.replace(/,/g, "")) : undefined;
  };
  const site = (s: string) => (SITE.test(s) ? (/^https?:/i.test(s) ? s : `https://${s}`) : undefined);
  const phone = (s: string) => (/^\+?[\d\s().-]{6,24}$/.test(s) && !/^\d{4}-\d{2}-\d{2}$/.test(s) && /^\d{6,15}$/.test(s.replace(/\D/g, "")) ? s : undefined);

  /** All of `s` as a value of `f`, or undefined. Words are only taken for a text field that was named. */
  const asValue = (f: TableField, s: string, ask: QuickAsk): unknown => {
    const said = fold(s);
    if (f.type === "choice") return f.options?.find((o) => fold(o) === said);
    if (f.type === "link") {
      const same = ask.names(String(f.table)).filter((n) => fold(n) === said);
      return same.length === 1 ? same[0] : undefined;
    }
    if (f.type === "yesno") return /^(?:yes|true|y)$/.test(said) ? true : /^(?:no|false|n)$/.test(said) ? false : undefined;
    if (f.type === "date" || f.type === "datetime") {
      const at = when(s, ask.now, PAST.test(nameOf(f)));
      // A time has no place in a field for days: the piece is kept whole somewhere else.
      return !at || (f.type === "date" && at.time) ? undefined : f.type === "date" ? at.day : `${at.day}T${at.time || "09:00"}`;
    }
    if (f.type === "email") return MAIL.test(s) ? s : undefined;
    if (f.type === "url") return site(s);
    if (f.type === "number") return amount(s);
    if (f.type === "list") return /^#[^\s#]+(?:\s+#[^\s#]+)*$/.test(s) ? s.split(/\s+/).map((w) => w.slice(1)) : undefined;
    return undefined;
  };

  /** A value as the row shows it before anything is kept. */
  const show = (f: TableField, v: unknown, now: Date): string => {
    if (v === true || v === false) return v ? "Yes" : "No";
    if (Array.isArray(v)) return v.join(", ");
    const d = f.type === "date" || f.type === "datetime" ? /^(\d{4})-(\d{2})-(\d{2})(?:T(.+))?$/.exec(String(v)) : null;
    if (!d) return String(v);
    const at = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3])), day = DAYS[at.getDay()] ?? "";
    return `${day.charAt(0).toUpperCase()}${day.slice(1, 3)} ${at.getDate()} ${LONG_MONTHS[at.getMonth()]}${at.getFullYear() === now.getFullYear() ? "" : ` ${at.getFullYear()}`}${d[4] ? ` at ${d[4]}` : ""}`;
  };

  /** Commas, semicolons and new lines part the pieces. Not the comma of 1,200, and not one inside quotes that open a piece. */
  const split = (s: string): { text: string; whole: boolean }[] => {
    const out: { text: string; whole: boolean }[] = [];
    let now = "", close = "", whole = false;
    const end = () => {
      if (now.trim()) out.push({ text: now.trim(), whole });
      now = "";
      whole = false;
    };
    const chars = Array.from(s);
    chars.forEach((ch, i) => {
      if (close) {
        if (ch === close) close = "";
        else now += ch;
        return;
      }
      const shut = ch === '"' ? '"' : ch === "\u201c" ? "\u201d" : "";
      if (shut && !now.trim() && chars.includes(shut, i + 1)) {
        close = shut;
        whole = true;
      } else if (ch === ";" || ch === "\n" || (ch === "," && !(/\d/.test(chars[i - 1] ?? "") && /^\d{3}(?!\d)/.test(chars.slice(i + 1, i + 5).join(""))))) end();
      else now += ch;
    });
    end();
    // "Jan 3, 2027" is one day.
    return out.reduce<typeof out>((all, p) => {
      const last = all[all.length - 1];
      if (last && !p.whole && /^(?:19|20)\d\d$/.test(p.text) && new RegExp(`(?:^|\\s)(?:${MONTH}\\s+\\d{1,2}|\\d{1,2}\\s+${MONTH})$`, "i").test(last.text)) last.text += ` ${p.text}`;
      else all.push(p);
      return all;
    }, []);
  };

  /** What is left of the line once it said where it goes, and whether it did. */
  const place = (t: TableSpec, line: string, app: string): { rest: string; named: boolean } => {
    const any = (list: string[]) => list.filter((n) => n.trim()).map(esc).sort((a, b) => b.length - a.length).join("|");
    const after = new RegExp(`^(?:add|put)\\s+(.+?)[\\s,]+(?:to|in|on)\\s+(?:my\\s+|the\\s+)?(?:${any([app, t.many])})[.]?$`, "is").exec(line);
    if (after?.[1]) return { rest: after[1], named: true };
    const before = new RegExp(`^(?:(?:add|put)\\s+(?:to|in|on)\\s+(?:my\\s+|the\\s+)?(?:${any([app, t.many])})|(?:(?:add|new)\\s+)?(?:(?:an?|new|my)\\s+)?(?:${any([app, t.one])}))(?=[\\s:,])[\\s:,]*(?:[-\\u2013]\\s+)?(.+)$`, "is").exec(line);
    // Many of them only with a ":", since "customers in Berlin" is a search.
    const listed = before ? null : new RegExp(`^(?:${any([app, t.many])})\\s*:\\s*(.+)$`, "is").exec(line);
    const rest = before?.[1] ?? listed?.[1];
    return rest ? { rest, named: true } : { rest: line.replace(/^add\s+(?=\S)/i, ""), named: false };
  };

  /** The line as a record of `t`, or null when nothing in it can name one. */
  return (t: TableSpec, typed: string, ask: QuickAsk): QuickRead | null => {
    const line = tools.text(typed, 2000, true);
    // The app's own name, whole or on its way: "customer li" is no customer called "li".
    if (fold(ask.app).startsWith(fold(line)) && fold(line).includes(fold(t.one))) return null;
    const { rest, named } = place(t, line, ask.app);
    const pieces = split(rest);
    const head = t.fields.find((f) => f.name === t.title);
    const first = pieces.shift();
    if (!head || !first || !/[\p{L}\p{N}]/u.test(first.text)) return null;
    while (pieces[0] && !pieces[0].whole && TAILS.test(pieces[0].text)) first.text += `, ${pieces.shift()?.text}`;

    // A visit goes by its result, or a day by its date: there every piece finds its field, the first one too.
    const words = head.type === "text" || head.type === "long" || head.type === "record";
    if (!words) pieces.unshift(first);
    const values: Record<string, unknown> = {};
    const said: { f: TableField; label: string; value: string }[] = [];
    const free = (test: (f: TableField) => boolean) => t.fields.filter((f) => (f !== head || !words) && f.type !== "file" && !f.works && !Object.hasOwn(values, f.name) && test(f));
    const label = (f: TableField) => tools.say(f).replace(/^./, (c) => c.toUpperCase());
    const put = (f: TableField, v: unknown) => {
      values[f.name] = v;
      said.push({ f, label: label(f), value: show(f, v, ask.now) });
    };
    let own = 0, matched = 0;
    const found = (f: TableField, v: unknown, sure: boolean): true => {
      put(f, v);
      matched += 1;
      if (sure) own += 1;
      return true;
    };
    const dates = () => free((f) => f.type === "date" || f.type === "datetime");
    /** The field a day is for: the one its words name, else one that lies on the same side of today. */
    const dateField = (lead: string, day: string, time: string): TableField | undefined => {
      const list = dates().filter((f) => !time || f.type === "datetime"), today = isoOf(ask.now), hint = /\b(?:due|by|deadline|until|till)\b/.test(lead) ? /due|by|until|deadline|\bend/ : CALLS.test(lead) ? CALLED : null;
      return (hint && list.find((f) => hint.test(nameOf(f)))) || list.find((f) => PAST.test(nameOf(f)) === day < today) || list[0];
    };
    /** The longest day at the start or the end of `s`, and the words that are left. */
    const dayIn = (s: string, endOnly = false): { day: string; left: string } | null => {
      const parts = s.split(/\s+/);
      // No day is longer than six words.
      for (let n = Math.max(0, parts.length - 6); n < parts.length; n++)
        for (const [day, left] of [[parts.slice(n), parts.slice(0, n)], ...(endOnly || n === 0 ? [] : [[parts.slice(0, parts.length - n), parts.slice(parts.length - n)]])] as [string[], string[]][])
          if (when(day.join(" "), ask.now, false)) return { day: day.join(" "), left: left.join(" ") };
      return null;
    };
    const putDay = (words: string, lead: string): boolean => {
      const at = when(words, ask.now, false), f = at && dateField(fold(lead), at.day, at.time), v = f && asValue(f, words, ask);
      // "call" and a field for the next contact: that is this table's day, not just any.
      return f && v !== undefined ? found(f, v, CALLS.test(fold(lead)) && CALLED.test(nameOf(f))) : false;
    };

    /** One piece in the field it is a value of. */
    const take = (s: string): boolean => {
      const low = fold(s);
      for (const f of free((f) => f.type === "choice" || f.type === "link")) {
        const v = asValue(f, f.type === "link" ? s.replace(/^(?:for|with|from|at)\s+/i, "") : s, ask);
        if (v !== undefined) return found(f, v, true);
      }
      for (const f of free((f) => f.type === "yesno")) for (const l of labels(f)) if (low === l || low === `not ${l}` || low === `no ${l}`) return found(f, low === l, true);
      // "stage talking", "phone: 555 0142", "3 nights". The longest name first: "contact next" is not "contact".
      const byName = free(() => true).flatMap((f) => labels(f).map((l) => ({ f, l }))).sort((a, b) => b.l.length - a.l.length);
      const plainText: { f: TableField; v: string }[] = [];
      for (const { f, l } of byName) {
        const m = new RegExp(`^${esc(l)}(?:\\s*[:=]\\s*|\\s+(?:is\\s+)?)(.+)$`, "is").exec(s.normalize("NFC")) ?? (f.type === "number" ? new RegExp(`^(\\S+)\\s+${esc(l)}$`, "i").exec(s) : null);
        if (!m?.[1]) continue;
        const v = asValue(f, m[1].trim(), ask);
        if (v !== undefined) return found(f, v, true);
        if (f.type === "text" || f.type === "long") plainText.push({ f, v: m[1].trim() });
        if (f.type === "list") return found(f, m[1].split(/[\s#]+/).filter(Boolean), true);
      }
      if (putDay(s, s)) return true;
      if (plainText[0]) return found(plainText[0].f, plainText[0].v, true);
      const mail = MAIL.test(s) ? free((f) => f.type === "email")[0] : undefined;
      if (mail) return found(mail, s, true);
      const link = site(s), at = link ? free((f) => f.type === "url")[0] : undefined;
      if (at) return found(at, link, false);
      const tel = phone(s.replace(/^(?:tel|phone|call|ring|mobile|cell)\.?:?\s+/i, "")), dial = tel ? free((f) => f.type === "text" && PHONES.test(nameOf(f)))[0] : undefined;
      if (dial) return found(dial, tel, true);
      const n = amount(s);
      if (n !== undefined) {
        // Which of several numbers it is cannot be told, unless it is money and one of them is.
        const all = free((f) => f.type === "number"), money = all.filter((f) => MONEY.test(nameOf(f)));
        const f = all.length === 1 ? all[0] : /[$€£₹]/.test(s) && money.length === 1 ? money[0] : undefined;
        if (f) return found(f, n, false);
      }
      const tags = free((f) => f.type === "list")[0], list = tags && asValue(tags, s, ask);
      return tags && list !== undefined ? found(tags, list, false) : false;
    };

    const kept: string[] = [];
    const more = words ? pieces.length : pieces.length - 1;
    let left = 0;
    for (const p of pieces) {
      if (!p.whole && take(p.text)) continue;
      const day = p.whole || dates().length === 0 ? null : dayIn(p.text);
      if (day && putDay(day.day, day.left)) {
        const f = said[said.length - 1]?.f, rest = fold(day.left).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        // "call Friday" is all in the date. "send the quote Friday" is not, so its words are kept as they were typed.
        if (rest.every((w) => LEADS.has(w) || (f && nameOf(f).split(" ").includes(w)))) continue;
      }
      kept.push(p.text);
      left += 1;
    }

    // What names the record, without what plainly is not a part of the name.
    let name = first.text;
    if (words && !first.whole) {
      const parts = name.split(/\s+/), at = parts.findIndex((w) => MAIL.test(w)), mail = at < 0 || parts.length < 2 ? undefined : free((f) => f.type === "email")[0];
      if (mail) {
        found(mail, parts[at], true);
        name = parts.filter((_, i) => i !== at).join(" ");
      }
      const day = dates().length ? dayIn(name, true) : null, before = day ? day.left.replace(/\s+(?:on|by|due|for|at|until)$/i, "").trim() : "";
      // "Black Friday" and "Ana May" are names. A day by its short name is one only in a piece of its own.
      if (day && before && !/\b(?:black|good|cyber|ash|easter|super|palm|holy|shrove|casual)$/i.test(before) && !/^(?:sun|mon|tues?|wed|thurs?|fri|sat)$/i.test(day.day) && putDay(day.day, name.slice(before.length))) name = before;
    }

    const long = t.fields.filter((f) => f !== head && f.type === "long");
    const notes = long.find((f) => NOTES.test(nameOf(f))) ?? long[0] ?? t.fields.find((f) => f !== head && f.type === "text" && NOTES.test(nameOf(f)));
    if (kept.length && notes) {
      const had = values[notes.name], all = [...(typeof had === "string" ? [had] : []), ...kept].join(", ");
      const i = said.findIndex((x) => x.f === notes);
      if (i >= 0) said.splice(i, 1);
      put(notes, all);
    } else if (kept.length && words) name = [name, ...kept].join(", ");
    else if (kept.length) return null;

    if (words && !name) return null;
    if (words) values[head.name] = name;
    return {
      values,
      name: words ? name : "",
      said: said.map(({ label, value }) => ({ label, value })),
      // What a new record starts with by itself is not asked for (fieldRules.ts `startsItself`).
      missing: t.fields.filter((f) => f.required && f.type !== "choice" && f.type !== "yesno" && (f.start === undefined || f.start === "last" || (f.type === "text" && f.start === "me")) && !Object.hasOwn(values, f.name)),
      named,
      fits: more > 0 && (own > 0 || (left === 0 && matched > 1)),
      matched,
    };
  };
}
