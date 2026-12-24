// "Put a PDF where it belongs" (Labs, `labsPaperTag`): whose bill or receipt a paper is. Taken when the paper says it in so many
// words, or when its letterhead agrees with its own web address or email. Left empty when it is not certain: the person then
// writes it. A name is one line of words, never an address or a number.
import { factsIn } from "../labs/facts";
import type { Unit } from "../labs/units";
import { agreed, type Found, type Sheet } from "./look";

export const NAME_MAX = 60;
const LEGAL = /\b(?:ltd|limited|llc|llp|inc|incorporated|plc|gmbh|corp(?:oration)?|co|company|b\.?v|n\.?v|s\.?a|s\.?r\.?l|ag|oy|ab|pvt|pty)\b\.?/giu;
const LABEL = /(?:(?:^|\|\s*)(?:from|supplier|seller|sold by|merchant|payable to|pay to|issued by|biller|store|shop)\s*[:|]|\b(?:From|Supplier|Seller|Sold by|Merchant|Issued by|[Pp]ayable to|Biller|Store)\s*:|\b[Mm]ake (?:cheques|checks) payable to\b:?)\s*/gmu;
const THANKS = /\bthank you for (?:shopping (?:at|with)|choosing|being with|your (?:order|purchase) (?:from|at|with)|visiting)\s+/giu;
const NAME = /\p{Lu}[\p{L}\p{N}&'’.+-]*(?:\s+(?:&|and|of|the|\p{Lu}[\p{L}\p{N}&'’.+-]*)){0,5}/gu;
const TO_THEM = /\b(?:bill(?:ed)? to|ship(?:ped)? to|deliver(?:ed)? to|sold to|customer|client|attn|attention|dear|invoice to|recipient)\b/iu;
const NOT_NAME = /\b(?:invoice|bill|receipt|order|statement|total|date|number|payment|due|page|tax|vat|confirmation|account|street|road|avenue|lane|p\.?o\.? box)\b/iu;
/** What starts the next thing on the line, where the page's own lines ran together: the name ends before it. */
const NEXT = /\s+(?:invoice|bill|receipt|order|statement|total|date|due|payment|account|tax|vat|customer|phone|tel|email|ship|amount|purchase|thank|paid|page|description|item|method|number)\b.*$/iu;
/** Mail that anyone can have says nothing about who sent the paper. */
const MAIL_HOSTS = /^(?:gmail|googlemail|outlook|hotmail|yahoo|icloud|proton|protonmail|live|aol|gmx|zoho)$/;

const squash = (t: string): string => t.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** A name as it is handed on: one line, and nothing that is a number of someone's. */
export function plainName(raw: string): string {
  const t = raw.replace(/\s+/g, " ").replace(/^[\s,;:|–-]+|[\s,;:|–-]+$/g, "").replace(/(?<!\b(?:ltd|inc|co|corp))\.$/iu, "").trim();
  return !t || t.length > NAME_MAX || /\d{5,}|@|https?:|www\./iu.test(t) || !/\p{L}{2}/u.test(t) ? "" : t;
}

/** The names of the web addresses and emails the paper gives: "citypower" of accounts@citypower.example. */
function domains(s: Sheet): Set<string> {
  const out = new Set<string>();
  for (const u of s.units) for (const h of factsIn(u.text)) {
    if (h.kind !== "contacts" || (h.tag !== "Email" && h.tag !== "Web address")) continue;
    const host = (h.tag === "Email" ? h.value.split("@")[1] ?? "" : h.value.replace(/^https?:\/\//iu, "").split(/[/?#:]/)[0] ?? "").toLowerCase().replace(/^www\./, "").split(".");
    const own = host.slice(0, -1).filter((p) => p.length > 3 || host.length === 2).at(-1) ?? "";
    if (own.length > 2 && !MAIL_HOSTS.test(own)) out.add(squash(own));
  }
  return out;
}

/** The parts of a passage that could each be a name: its cells, or all of it. */
function pieces(u: Unit): { text: string; start: number }[] {
  const out: { text: string; start: number }[] = [];
  let at = 0;
  for (const text of u.text.split(/\s\|\s|\s{2,}|,\s|\s[·•–—]\s/u)) { const start = u.text.indexOf(text, at); out.push({ text, start }); at = start + text.length; }
  return out;
}

export function shopOf(s: Sheet): Found<string> | null {
  const key = (v: string) => squash(v.replace(LEGAL, ""));
  const read = (list: Found<string>[]): Found<string> | null | undefined => {
    const good = list.map((f) => ({ ...f, value: plainName(f.value) })).filter((f) => f.value && !NOT_NAME.test(f.value));
    return good.length ? agreed(good, key) : undefined;
  };
  // Only where it is certain that the name ends: at the end of its line, at a mark, or before a word that starts something else.
  const told = (label: RegExp) => s.units.flatMap((u) => [...u.text.matchAll(label)].flatMap((m) => {
    const start = m.index + m[0].length, n = new RegExp(NAME.source, "yu");
    n.lastIndex = start;
    const whole = n.exec(u.text)?.[0] ?? "", value = whole.replace(NEXT, ""), after = u.text.slice(start + whole.length);
    return whole && (value !== whole || /^\s*(?:$|[|,.;()·•])/u.test(after) || /^\s+(?:invoice|receipt|order|total|date|tel|email|phone|www|http)/iu.test(after)) ? [s.found(u, { value, start, end: start + value.length })] : [];
  }));
  const said = read(told(LABEL)) ?? read(told(THANKS));
  if (said) return said;
  const web = domains(s), head: Found<string>[] = [], legal: Found<string>[] = [];
  s.top.forEach((u, i) => {
    const above = s.top[i - 1];
    if (TO_THEM.test(u.text) || (above && TO_THEM.test(above.text) && above.text.length < 40)) return;
    for (const p of pieces(u)) {
      // "City Power Ltd        INVOICE" is one line of the page.
      const value = plainName(p.text.replace(/\s+(?:(?:TAX|SALES)\s+)?(?:INVOICE|RECEIPT|BILL)$/u, ""));
      if (!value || NOT_NAME.test(value) || !/^[\p{Lu}\p{N}]/u.test(value) || value.split(" ").length > 6) continue;
      const f = s.found(u, { value, start: p.start, end: p.start + Math.min(p.text.length, p.text.indexOf(value) + value.length) });
      if (web.has(key(value)) || web.has(squash(value))) head.push(f);
      else if (new RegExp(`${LEGAL.source}$`, "iu").test(value) && key(value).length > 2) legal.push(f);
    }
  });
  return read(head) ?? read(legal) ?? null;
}
