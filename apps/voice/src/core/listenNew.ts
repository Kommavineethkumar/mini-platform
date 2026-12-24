// What the team left somebody, as sentences to hear: a message, and a handoff told in a few sentences instead of its screen's labels.
// Pure: no room, no voice, no DOM. The words are teammates', cleaned already as they are for the screen (`plain`), and only ever go to
// the voice. An address is said by its site, a file by its name, and code and long ids are only mentioned; the screen has them whole.
import { plainInline, splitSentences, spoken, type Sentence } from "./readAloud";
import { pointOf, type TeamHandoff } from "./teamHandoff";
import { leadOf, NEWS_MS, type TeamMessage } from "./teamSay";
import { hostOf } from "./webUrl";

export interface ToHear {
  key: string;
  /** Said once, before the first sentence: whose it is. */
  lead: string;
  sentences: Sentence[];
  /** For each sentence the line it is from: "title", "summary~0", or a question or task as `pointOf` names it; "" for Voice's own words. */
  parts: string[];
  /** Some of it is only on the screen, so hearing this to the end is not hearing all of it. */
  cut: boolean;
}

/** The most that is said of one line, and of a handoff's summary, questions and tasks each: about seven minutes in all. */
export const LINE_SAID = 600;
export const PART_SAID = 2500;

// ------------------------------------------------------------------ words

const CODE = /`{3}[^`]*`{3}|`([^`]+)`/g;
/** Up to four words in code marks are most often a name, and said. */
const WORDS = /^(?=.{1,30}$)[\p{L}\p{M}\p{N}]+(?:[ .'’-][\p{L}\p{M}\p{N}]+){0,3}$/u;
/** An address; a file by its path; anything with no end to it; and a run of letters and digits, which may be an id. */
const ODD = /(?<link>(?:\b[a-z][a-z0-9+.-]{1,19}:\/\/|\bwww\.)[^\s<>"'`]+)|(?<file>(?:[\w.@~-]{0,60}\/){1,20}[\w@-]{1,60}\.[a-z]\w{0,5}\b)|(?<long>[!-~]{41,})|(?<run>(?<![\p{L}\p{N}_-])[A-Za-z0-9][A-Za-z0-9_-]{7,}(?![\p{L}\p{N}]))/giu;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Letters and digits in turns ("a577868e5"), which no word and no "launch2026" has. */
const isId = (s: string) => UUID.test(s) || s.split(/[_-]/).some((p) => p.length >= 8 && (p.match(/[a-z](?=\d)|\d(?=[a-z])/gi)?.length ?? 0) >= 3);

function linkSaid(u: string): string {
  const end = /[.,;:!?)\]]+$/.exec(u)?.[0] ?? "", at = u.slice(0, u.length - end.length), host = /^(?:https?:|www\.)/i.test(at) ? hostOf(/^www\./i.test(at) ? `https://${at}` : at) : "";
  return `${host && host.length <= 40 ? `a link to ${host}` : "a link"}${end}`;
}
/** A teammate's line without what no voice should spell out. */
function brief(text: string): string {
  const t = plainInline(text.replace(/^\s*[-*+•]\s+/, "").replace(CODE, (_, one?: string) => (one && WORDS.test(one) ? one : "some code")));
  return t.replace(ODD, (all: string, ...m: unknown[]) => {
    const g = m.at(-1) as Record<"link" | "file" | "long" | "run", string | undefined>;
    if (g.link) return linkSaid(g.link);
    if (g.file) return all.slice(all.lastIndexOf("/") + 1);
    if (g.long) return "something long";
    return isId(all) ? "an ID" : /^\d{12,}$/.test(all) ? "a long number" : all;
  });
}
/** With an end, so that the voice rests between two lines. */
const ended = (t: string) => (/[.!?…:;。！？।؟]["'”’)\]]*$/.test(t) ? t : `${t}.`);
const nameSaid = (name: string) => spoken(brief(name));

class Telling {
  readonly sentences: Sentence[] = [];
  readonly parts: string[] = [];
  cut = false;
  own(say: string) { this.sentences.push({ text: say, say }); this.parts.push(""); }
  line(part: string, text: string, before = "") {
    let t = brief(text);
    if (t.length > LINE_SAID) { t = `${t.slice(0, LINE_SAID).replace(/\s+\S*$/, "").replace(/[\uD800-\uDBFF]$/, "")}…`; this.cut = true; }
    for (const s of splitSentences(ended(before + t))) { this.sentences.push({ text: s, say: spoken(s) }); this.parts.push(part); }
  }
  /** Whole lines, as many as there is time for. */
  lines(list: readonly { part: string; text: string; before?: string }[]) {
    let said = 0;
    for (const l of list) {
      if (said && said + Math.min(l.text.length, LINE_SAID) > PART_SAID) { this.cut = true; return; }
      said += Math.min(l.text.length, LINE_SAID);
      this.line(l.part, l.text, l.before);
    }
  }
  done(key: string, lead: string): ToHear {
    // Only pictures or signs: said, so that it does not pass in silence.
    if (!this.sentences.some((s) => s.say)) this.own("There are no words in it to read aloud.");
    return { key, lead, sentences: this.sentences, parts: this.parts, cut: this.cut };
  }
}

export function messageToHear(m: TeamMessage): ToHear {
  const t = new Telling();
  // A message is heard whole, however long its one line is.
  for (const s of splitSentences(brief(m.text))) { t.sentences.push({ text: s, say: spoken(s) }); t.parts.push(""); }
  return t.done(m.key, leadOf({ ...m, by: nameSaid(m.by) || "a teammate", to: nameSaid(m.to) }));
}

export function handoffToHear(h: TeamHandoff): ToHear {
  const t = new Telling(), open = h.questions.filter((q) => q.open), free = h.tasks.filter((x) => !x.taken);
  t.line("title", h.title);
  t.lines(h.summary.map((text, i) => ({ part: `summary~${i}`, text })));
  if (open.length) t.own(open.length === 1 ? "One question is still open." : `${open.length} questions are still open.`);
  t.lines(open.map((q) => ({ part: pointOf("question", q.id), text: q.text })));
  if (free.length) t.own(free.length === 1 ? "Nobody has taken this task yet." : `Nobody has taken these ${free.length} tasks yet.`);
  t.lines(free.map((x) => { const who = x.forMe ? "you" : x.for ? nameSaid(x.for) : ""; return { part: pointOf("task", x.id), text: x.text, before: who && `For ${who}: ` }; }));
  if (h.finished) t.own("Everything in it is answered and done.");
  if (t.cut) t.own("There is more in it on the screen.");
  return t.done(h.key, h.mine ? "" : `${nameSaid(h.by) || "A teammate"} shared a handoff: `);
}

// ------------------------------------------------------------------ what is new

/** A teammate's, of the last days, that this person neither heard nor opened on this device. */
export const isNews = (x: Pick<TeamMessage, "key" | "mine" | "waiting" | "at">, heard: ReadonlySet<string>, now: number) => !x.mine && !x.waiting && now - x.at < NEWS_MS && !heard.has(x.key);

/** In which order what is new is read: messages for this person, handoffs with a task for them, the other messages, then the other handoffs; each the oldest first. */
export function inOrder(messages: readonly TeamMessage[], handoffs: readonly TeamHandoff[]): string[] {
  const old = <T extends { at: number; key: string }>(l: readonly T[]) => [...l].sort((a, b) => a.at - b.at).map((x) => x.key);
  const asks = (h: TeamHandoff) => h.tasks.some((t) => t.forMe && !t.taken);
  return [...old(messages.filter((m) => m.forMe)), ...old(handoffs.filter(asks)), ...old(messages.filter((m) => !m.forMe)), ...old(handoffs.filter((h) => !asks(h)))];
}

/** What was heard, with one more. `there`: all that there is, when that is known for certain, so that what is gone is forgotten. */
export const withHeard = (heard: readonly string[], key: string, there: readonly { key: string }[] | null): string[] =>
  [...(there ? heard.filter((k) => there.some((x) => x.key === k)) : heard), key].slice(-1000);
export const heardFrom = (v: unknown): string[] => (Array.isArray(v) ? v.filter((k): k is string => typeof k === "string") : []);
