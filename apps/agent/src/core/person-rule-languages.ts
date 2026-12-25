// The person's rules in the other languages Voice listens in (apps/voice/src/core/settings.ts), put into the plain English that
// person-rule-words.ts reads. It is a table of words, not a translator: what no line below knows stays as it was typed, and a
// word nobody knows leaves the rule to the agent. So a gap here costs a check, and never makes one that was not asked for.
// Pure. Names, apps and addresses pass through; accents are folded for the looking up and put back in names.
import { foldLatin, type RuleLanguage, type RuleTable as Table } from "./languages/shared";
import { rules as DE } from "./languages/de";
import { rules as ES } from "./languages/es";
import { rules as FR } from "./languages/fr";
import { rules as HI } from "./languages/hi";
import { rules as IT } from "./languages/it";
import { rules as JA } from "./languages/ja";
import { rules as PT } from "./languages/pt";
import { rules as TA } from "./languages/ta";
import { rules as ZH } from "./languages/zh";
export type { RuleLanguage };

/** The letters a language is written in: a class of its own compiles many times faster than "any letter". */
const LETTERS: Record<string, string> = { hi: "a-z\\u0900-\\u097f", ta: "a-z\\u0b80-\\u0bff" };
const LATIN = "a-z\\u00df-\\u024f";
/** `\\p{L}` and `\\p{M}` in a pattern, as those letters. */
function narrowed(p: string, letters: string): string {
  let out = "", inside = false;
  for (let i = 0; i < p.length; i++) {
    const three = p.slice(i, i + 5);
    if (three === "\\p{L}" || three === "\\p{M}") { out += three === "\\p{M}" && inside ? "" : inside ? letters : `[${letters}]`; i += 4; continue; }
    if (p[i] === "\\") { out += p.slice(i, i + 2); i++; continue; }
    if (p[i] === "[") inside = true; else if (p[i] === "]") inside = false;
    out += p[i];
  }
  return out;
}
const TABLES: readonly Table[] = [DE, ES, FR, IT, PT, HI, TA, JA, ZH];
/** The languages a rule is read in, English first. */
export const RULE_LANGUAGES: readonly RuleLanguage[] = [{ code: "en", name: "English" }, ...TABLES.map(({ code, name }) => ({ code, name }))];

/** Everyday words of the languages in Latin letters, two of which say that a text is in one of them. */
const EVERYDAY = [
  "der|die|das|dem|den|ein|eine|einen|und|oder|ich|du|mich|mir|nicht|nichts|kein|keine|immer|zu|zum|zur|mit|mein|meine|meinen|meiner|von|vor|nach|bei|bitte|wenn|bevor|auf|fur|ist|sei|am|im|nie|mehr|als|aus|an",
  "el|los|las|una|un|que|con|mi|mis|siempre|por|para|del|de|en|no|nunca|antes|cuando|si|me|es|se|y|al|a|sin",
  "le|les|des|du|une|un|et|mes|mon|ma|toujours|avec|pour|dans|sur|ne|pas|jamais|avant|quand|si|tu|moi|de|la|a|en|sans|au|aux",
  "il|lo|gli|le|la|una|un|che|con|sempre|miei|mio|mia|per|della|dei|di|non|mai|prima|quando|se|mi|e|a|in|senza|alle",
  "o|os|as|uma|um|que|com|meu|meus|minha|sempre|para|do|da|de|em|nao|nunca|antes|quando|se|me|e|a|ao|sem",
].map((w) => new RegExp(`(?<![a-z])(?:${w})(?![a-z])`, "g"));
/** Whether a text is in a language of the tables, however little of it they know. */
export function looksRead(text: string): boolean {
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Devanagari}\p{Script=Tamil}]/u.test(text)) return true;
  const s = foldLatin(text).toLowerCase(), words = s.split(/\s+/).length;
  return EVERYDAY.some((re) => (s.match(re)?.length ?? 0) >= Math.max(2, words * 0.25));
}

/** Digits of other scripts, full-width forms and the dot under Hindi letters. */
const plainForms = (s: string) => s.normalize("NFKC").replace(/\u093C/g, "").replace(/ß/g, "ss").replace(/[’‘]/g, "'").replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966)).replace(/[௦-௯]/g, (d) => String(d.charCodeAt(0) - 0xbe6)).replace(/[‑–—]/g, "-");

const LATIN_NAME = "[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+|@[\\w-]+(?:\\.[\\w-]+)+";
/** Capitalised words that are things in German, where every noun has a capital. */
const DE_THINGS = /^(?:Kund\w*|Kolleg\w*|Leut\w*|Freund\w*|Famili\w*|Eltern|Chef\w*|Team\w*|Bericht\w*|Notiz\w*|Text\w*|Code\w*|Artikel\w*|Brief\w*|Dokument\w*|Datei\w*|Foto\w*|Bild\w*|Test\w*|Kommentar\w*|List\w*|Rechnung\w*|Zusammenfassung\w*|Vertr[aä]g\w*|Mitarbeiter\w*|Partner\w*|Firm\w*|Presse|Bank\w*|Fremd\w*|Unbekannt\w*|Internet|Web|Netz)$/;

/** Whom somebody works as, not who they are. */
const ROLES = /^(?:डॉक्टर|डाक्टर|सर|मैडम|माता|पिता|मम्मी|पापा|भाई|दीदी|गुरु|पंडित|業者|お?客|皆|みな|お?母|お?父|お?兄|お?姉|店員|担当者?|運転手|医者|お医者|先方|取引先|上司|部長|課長|社長|先生|家主|大家|オーナー|スタッフ|ユーザー|メンバー)$/;
/** In Latin letters and with a capital, and yet not somebody: short forms, days, and what a rule is about. */
const NOT_A_NAME = /\b(?:[A-Z]{2,5}s?|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)days?|Weekends?|E-?mails?|Mails?|Messages?|Meetings?|Calls?|Events?|Mini|Slack|WhatsApp|Teams|Zoom|Google|Outlook|Gmail|Telegram|Signal|Discord|Instagram|Facebook|Twitter|LinkedIn|YouTube|Amazon|Calendar|Internet|Online|Euros?|Dollars?)\b/;
const HINDI_FIRST = /^(?:Kabhi|Koi|Kuch|Mujhse|Bina|Sirf|Raat|Subah|Shaam|Har|Meri|Mere|Kisi|Jab|Kripya|Please)$/;

interface Put { text: string; people: string[] }
const rules = new Map<string, readonly (readonly [RegExp, string])[]>();
const compiled = (t: Table) => {
  let r = rules.get(t.code);
  if (!r) {
    const l = LETTERS[t.code] ?? LATIN;
    r = t.words.map(([p, to]) => [new RegExp(t.code === "ja" || t.code === "zh" ? `(?:${p})` : narrowed(t.joined ? `(?:${p})` : `(?<![\\p{L}\\p{M}\\d_])(?:${p})(?:(?<=[^\\p{L}\\p{M}\\d])|(?![\\p{L}\\p{M}_]))`, l), "giu"), to] as const);
    rules.set(t.code, r);
  }
  return r;
};

function put(typed: string, t: Table, apps: readonly string[]): Put | undefined {
  let s = foldLatin(plainForms(typed));
  const whole = typed.normalize("NFKC");
  if (!t.sign.test(s)) return undefined;
  const people: string[] = [], kept: string[] = [];
  const hold = (x: string) => { kept.push(x); return ` <k${kept.length - 1}> `; };
  const person = (x: string) => { people.push(x); return `<p${people.length - 1}>`; };
  // Apps and web addresses go through as they are.
  for (const a of [...apps].sort((x, y) => y.length - x.length)) if (a.length > 1) s = s.replace(new RegExp(`(?<![\\p{${t.joined ? "Script=Latin" : "L"}}\\d])${a.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{Script=Latin}\\d])`, "gu"), () => hold(a));
  s = s.replace(new RegExp(LATIN_NAME, "gu"), (m) => person(m));
  s = s.replace(/(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?/gi, (m) => (/\d$/.test(m) ? m : hold(m)));
  if (t.code === "ja") s = s.replace(/([\p{Script=Han}\p{Script=Katakana}ー]{2,8})(?=さん|様|くん|君|ちゃん)/gu, (m) => (ROLES.test(m) ? m : person(m)));
  if (t.code === "zh") s = s.replace(/(?<=给|跟|和|与|向|联系|了|除)([\p{Script=Han}]{2,3}?)(?:先生|女士|小姐|老师)/gu, (_m, n: string) => person(n));
  if (t.code === "hi") s = s.replace(/([\p{Script=Devanagari}\p{M}]{2,}) जी(?![\p{L}\p{M}])/gu, (m, n: string) => (ROLES.test(n) ? m : person(n)));
  // In a script with no capitals a name in Latin letters stands out by itself.
  if (["hi", "ta", "ja", "zh"].includes(t.code)) s = s.replace(/(?<![<\w])\p{Lu}[\p{Script=Latin}'’-]*\p{Script=Latin}(?: \p{Lu}[\p{Script=Latin}'’-]*\p{Script=Latin})*/gu, (m, at: number) => (NOT_A_NAME.test(m) || (at === 0 && HINDI_FIRST.test(m)) ? m.toLowerCase() : person(m)));
  for (const [re, to] of compiled(t)) s = s.replace(re, (...g: unknown[]) => ` ${to.replace(/\$(\d)/g, (_x, n: string) => (g[Number(n)] as string | undefined) ?? "")} `).replace(/\s+/g, " ").trim();
  s = s.replace(/(\d):(?!\d)/g, "$1").replace(/\s+/g, " ")
    .replace(/(\d[\d,.]*)\s?万/g, (_m, n: string) => String(Number(n.replace(/,/g, "")) * 10_000)).replace(/(\d[\d,.]*)\s?千/g, (_m, n: string) => String(Number(n.replace(/,/g, "")) * 1_000))
    .replace(/(\d)\s?(円|日元)/g, "$1 jpy").replace(/(\d)\s?(元|块钱?|人民币)/g, "$1 cny").replace(/(\d)\s?(ドル|美元|dolares|dollari|dolar)/g, "$1 dollars").replace(/(\d)\s?(ユーロ|欧元|euro)(?![\p{L}])/gu, "$1 euros").replace(/(\d)\s?(英镑|libras|livres|sterline|pfund)(?![\p{L}])/giu, "$1 pounds").replace(/(\d)\s?(卢比|rupias?|rupie|roupies|rupien)(?![\p{L}])/giu, "$1 rupees").replace(/(\d)\s?reais\b/gi, "$1 brl").replace(/(\d)\s?dolare?s?\b/gi, "$1 dollars").replace(/(\d)\s?francs? suisses?|(\d)\s?franken\b/gi, "$1$2 chf");
  s = s.replace(/\buntil (?=\d)/g, "before ");
  if (t.manyNots) { let seen = false; s = s.replace(/\bnever\b(?! ask me)/g, (m) => { if (seen) return " "; seen = true; return m; }); }
  s = s.replace(/<write>/g, kept.length ? "change" : "send");
  if (t.code === "de") s = s.replace(/(?<![<\w])\p{Lu}[\p{L}'’-]+(?:\s\p{Lu}[\p{L}'’-]+)*/gu, (m, at: number) => (DE_THINGS.test(m) || !/(?:^|\s)(?:to|with|from|and|or|except|but|send|reply|email|contact|,)(?:\s(?:never|only|always))?\s?,?\s?$/i.test(s.slice(0, at)) || /(?:^|\s)send\s(?:never\s)?$/i.test(s.slice(0, at)) && !/schreib/i.test(typed) ? m.toLowerCase() : m));
  // Names come back as they were typed, with their accents.
  const original = [...whole.matchAll(/[\p{L}\p{M}'’-]+/gu)].map((m) => m[0]);
  s = s.replace(/<p(\d+)>/g, (_m, n: string) => ` to Person${"abcdefghijklmnopqrstuvwxyz"[Number(n)] ?? "z"} `).replace(/<k(\d+)>/g, (_m, n: string) => kept[Number(n)]);
  return { text: s.replace(/\s+/g, " ").replace(/\s,/g, ",").replace(/^[,\s]+|[,\s]+$/g, ""), people: [...people.map((p) => original.find((o) => foldLatin(plainForms(o)) === p) ?? p)] };
}

/** A rule is a sentence or two: anything longer is not looked at. */
const MAX = 400;

export interface InEnglish extends RuleLanguage { text: string; /** Puts a person the reader found back into the words that were typed. */ person(found: string): string }
/** The same rule in the reader's English, once for each language it may be in. */
export function inEnglish(typed: string, apps: readonly string[]): InEnglish[] {
  const out: InEnglish[] = [];
  if (typed.length > MAX) return out;
  for (const t of TABLES) {
    const got = put(typed, t, apps);
    if (!got) continue;
    const words = [...typed.normalize("NFC").matchAll(/[\p{L}\p{M}'’-]+/gu)].map((m) => m[0]);
    out.push({ code: t.code, name: t.name, text: got.text, person: (p) => { const m = /^Person([a-z])$/.exec(p); return m ? got.people["abcdefghijklmnopqrstuvwxyz".indexOf(m[1])] ?? p : p.split(" ").map((w) => words.find((x) => foldLatin(plainForms(x)) === w) ?? w).join(" "); } });
  }
  return out;
}
