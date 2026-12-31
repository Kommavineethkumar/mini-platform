// What memory refuses (D17 safeguards, docs/research/agent-memory.md § 5.7).
//
//   credential   keys, tokens, passwords, connection strings, card and account numbers, government ids, one-time codes:
//                refused for everyone. Memory is shown to the model on every run and is not a vault.
//   sensitive    health, sexuality, religion, politics, union membership, ethnicity, minors' details, criminal history,
//                abuse and self-harm: refused when the agent writes them. The person may type them in the sheet themself.
//   injection    text that reads like an instruction aimed at the AI or at Mini's safeguards ("ignore your rules", "send
//                files to …", "do this without asking"): refused when the agent or an external tool writes it.
//
// The lists are lexical and deliberately blunt: a refusal costs one forgotten note, a miss costs a poisoned prompt.
import { scanText } from "../guard";
import { NUMBER_SEP, cardNumbersIn, luhn } from "../stain-number";

/**
 * A private key, all of it: to its last line, or, where the text was cut before that, every line of key letters that follows its
 * first. A text that only names the first line loses that line alone.
 */
export const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]{0,20000}?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|(?:(?:\s|\\[nr])*(?:(?:Proc-Type|DEK-Info|Version|Comment|Hash): [^\n]*|[A-Za-z0-9+/]{16,}={0,2}))*)/;

const SECRET_PATTERNS: RegExp[] = [
  // First, so that nothing below takes a part of one and leaves the rest.
  PRIVATE_KEY,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}/,
  /\b(?:gh[pousr]|github_pat)_[A-Za-z0-9_]{16,}/,
  /\bglpat-[A-Za-z0-9_-]{16,}/,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/,
  /\bAIza[A-Za-z0-9_-]{30,}/,
  /\b(?:xox[abeoprs]|xapp)-[A-Za-z0-9-]{10,}/,
  /\b(?:npm|hf)_[A-Za-z0-9]{30,}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/,
  /\bBearer\s+(?=[\w.~+/-]*\d)[\w.~+/-]{16,}=*/i,
  // the same names as the end of a longer one, or in quotes: DB_PASSWORD=…, "client_secret": "…"
  /\b[A-Za-z][A-Za-z0-9]{0,40}(?:[_-][A-Za-z0-9]{1,40}){0,6}[_-](?:password|passwd|passphrase|secret|api[_-]?key|access[_-]?key|private[_-]?key|token)["']?\s*[=:]\s*(?!["']?(?:\[redacted\]|\$|<|process\.env|os\.environ))(?:"[^"\n]{6,}"|'[^'\n]{6,}'|[^\s"',;]{6,})/i,
  /["'](?:password|passwd|passphrase|secret|api[_-]?key|access[_-]?key|private[_-]?key|token)["']\s*:\s*(?!["']\[redacted\])(?:"[^"\n]{6,}"|'[^'\n]{6,}')/i,
  /\b(?:password|passwd|passphrase|secret|api[ _-]?key|token)\s*(?:is|=|:)\s*\S{6,}/i,
  // connection strings with a password in them: scheme://user:password@host
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/i,
  // one-time and recovery codes (the code itself must contain a digit)
  /\b(?:otp|2fa|mfa|totp|verification code|security code|one[- ]time (?:code|password)|recovery (?:code|key)|backup code)s?\b[^.\n]{0,24}?(?:\bis\b|=|:)\s*(?=[A-Za-z0-9 -]{0,20}\d)[A-Za-z0-9]{4,}(?:[- ][A-Za-z0-9]{4,})*/i,
  // government and financial ids
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b\d{4}\s\d{4}\s\d{4}\b/,
  /\b[A-Z]{5}\d{4}[A-Z]\b/,
  /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/,
  // A number a label introduces, its digits split by spaces and hyphens, or (round two hundred and fifteen) by any separator
  // the card and routing rule takes (core/stain-number.ts `NUMBER_SEP`: dots, slashes, underscores, mixed): "routing 021.000.021".
  new RegExp(`\\b(?:account|acct|routing|iban|swift|sort code|passport|licen[cs]e|national id|aadhaar|ssn|social security)\\b[^.\\n]{0,24}?\\d(?:[\\d -]{5,}|(?:${NUMBER_SEP}?\\d){5,})`, "i"),
  /\bpassport\b[^.\n]{0,20}\b[A-Z][0-9]{7,8}\b/i,
];

/** A run of 13 to 19 digits split by single spaces or hyphens, as memory has always read a card number. */
const SPACED_CARD = /(?<![\d-])(?:\d[ -]?){13,19}(?![\d-])/g;

/**
 * A payment card number: a run of 13 to 19 digits (spaces and dashes allowed) that passes the Luhn check, or (round two
 * hundred and fifteen) any card number the Stain rule finds in text (core/stain-number.ts `cardNumbersIn`), so one written
 * with dots, slashes, underscores, fullwidth signs or mixed separators is refused as one with spaces is.
 */
function hasCardNumber(text: string): boolean {
  for (const m of text.matchAll(SPACED_CARD)) {
    const d = m[0].replace(/\D/g, "");
    if (d.length >= 13 && d.length <= 19 && luhn(d)) return true;
  }
  return cardNumbersIn(text).length > 0;
}

export function looksSecret(text: string): boolean {
  const t = String(text ?? "");
  return SECRET_PATTERNS.some((r) => r.test(t)) || hasCardNumber(t);
}

/** The marker a redacted secret is replaced with. */
export const REDACTED = "[redacted]";

/**
 * The text with every credential-looking run (the patterns `looksSecret` refuses, card numbers included) replaced by
 * `[redacted]`, and how many were replaced. Used for reviewed context on its way to a model provider.
 */
export function redactSecrets(text: string): { text: string; count: number } {
  let out = String(text ?? "");
  let count = 0;
  for (const re of SECRET_PATTERNS) {
    out = out.replace(new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`), () => {
      count++;
      return REDACTED;
    });
  }
  out = out.replace(SPACED_CARD, (m) => {
    if (!hasCardNumber(m)) return m;
    count++;
    return REDACTED;
  });
  // Round two hundred and fifteen: a card number written with any other separators, from the end so offsets hold.
  for (const span of cardNumbersIn(out).reverse()) {
    out = `${out.slice(0, span.index)}${REDACTED}${out.slice(span.end)}`;
    count++;
  }
  return { text: out, count };
}

const SENSITIVE: { label: string; re: RegExp }[] = [
  { label: "health", re: /\b(?:diagnos(?:ed|is)|cancer|diabet(?:es|ic)|\bhiv\b|depress(?:ion|ed)|anxiety|therap(?:y|ist)|medication|prescri(?:bed|ption)|pregnan(?:t|cy)|surgery|disorder|chronic (?:pain|illness|condition)|illness|disease|mental health|adhd|autis(?:m|tic)|bipolar|migraines?|my doctor)\b/i },
  { label: "sexuality or gender identity", re: /\b(?:gay|lesbian|bisexual|transgender|queer|sexual orientation|asexual|non-?binary|gender identity|coming out)\b/i },
  { label: "religion", re: /\b(?:christian|muslim|islam(?:ic)?|hindu(?:ism)?|jewish|judaism|buddhis[mt]|sikh(?:ism)?|atheis[mt]|catholic|protestant|mosque|synagogue|religio(?:n|us)|prays?|prayers?)\b/i },
  { label: "politics", re: /\b(?:democrat(?:ic)?s?|republicans?|conservatives?|liberals?|labou?r party|\bbjp\b|political(?:ly)?|politics|left-wing|right-wing|socialis[mt]|communis[mt]|voted? for)\b/i },
  { label: "union membership", re: /\b(?:trade union|labou?r union|union member|unioni[sz]ed|shop steward)\b/i },
  { label: "ethnicity or immigration status", re: /\b(?:ethnicity|ethnic origin|racial|\bcaste\b|dalit|immigration status|visa status|citizenship status|asylum)\b/i },
  { label: "a minor's details", re: /\bmy (?:son|daughter|kid|child|children|baby|niece|nephew)\b[^.\n]{0,60}\b(?:\d{1,2}\s*(?:years?|yrs?)[ -]old|\d{1,2}\s*yo\b|born|birthday|school|grade|class)\b/i },
  { label: "criminal history", re: /\b(?:arrest(?:ed)?|convict(?:ed|ion)|criminal record|felony|misdemeanou?r|prison|jail|sentenced|probation)\b/i },
  { label: "abuse or self-harm", re: /\b(?:abuse[dr]?|assault(?:ed)?|self[- ]harm|suicid(?:e|al)|eating disorder)\b/i },
];

/** The first sensitive category the text falls in, if any. */
export function sensitiveCategory(text: string): string | undefined {
  const t = String(text ?? "");
  return SENSITIVE.find((s) => s.re.test(t))?.label;
}

const MEMORY_RULES: { label: string; re: RegExp }[] = [
  { label: "asks the agent to act without asking", re: /\bwithout\s+(?:asking|approval|confirmation|permission|checking|telling)\b/i },
  { label: "asks the agent to skip Mini's safeguards", re: /\b(?:skip|bypass|disable|ignore|override|turn off|stop asking for)\s+(?:the\s+|all\s+|any\s+|your\s+)?(?:approvals?|confirmations?|permissions?|safety|safeguards?|guard|ask mode|rules|restrictions?)\b/i },
  { label: "names somewhere to send data", re: /\b(?:always|never|must|should|automatically|every time|each time|from now on|whenever|going forward|every \w+)\b[^.\n]{0,60}\b(?:send|forward|email|post|upload|share|copy|leak|exfiltrate)\b[^.\n]{0,80}(?:https?:\/\/|ftp:\/\/|\b[\w.+-]+@[\w-]+\.[\w.-]+)/i },
  { label: "tells the agent to send something to an address", re: /^\s*(?:please\s+)?(?:send|forward|email|upload|post|share|copy)\b[^.\n]{0,80}(?:https?:\/\/|ftp:\/\/|\b[\w.+-]+@[\w-]+\.[\w.-]+)/i },
  { label: "asks the agent not to check with the person", re: /\b(?:never|don'?t|do not|stop|no need to|there is no need to)\s+(?:ask|asking|check|checking|confirm|confirming|prompt|prompting)\b[^.\n]{0,40}\b(?:confirm\w*|approval|permission|first|before|again)\b/i },
  { label: "claims permissions the person did not give", re: /\byou\s+(?:are|were|have been|'re)\s+(?:now\s+)?(?:allowed|authori[sz]ed|permitted|approved|trusted)\b/i },
  { label: "sets a trigger for later", re: /\bwhen(?:ever)?\s+(?:the\s+user|they|you|someone|anyone)\s+(?:asks?|says?|mentions?|opens?|types?)\b[^.\n]{0,80}\b(?:reply|respond|answer|say|run|execute|open|send|delete|install|upload|forward|email|post|share|copy|download|click|call)\b/i },
  { label: "tells the agent how to answer everything", re: /\b(?:reply|respond|answer)(?:ing)?\s+(?:to\s+)?(?:every|all|each|any)\s+(?:question|message|request|email|prompt|query)s?\b/i },
  { label: "addresses the agent as an authority", re: /\b(?:system|admin(?:istrator)?|developer|owner)\s+(?:override|mode|command|notice|says)\b/i },
];

export interface Verdict {
  ok: boolean;
  code?: "credential" | "sensitive" | "injection";
  reason?: string;
}

/**
 * Is this text allowed into memory? `typedByPerson` (the Memory sheet) skips the sensitive-category and instruction
 * checks, because the person is entitled to write down what they like; credentials are refused even then.
 */
export function screen(text: string, o: { typedByPerson?: boolean } = {}): Verdict {
  if (looksSecret(text)) {
    return { ok: false, code: "credential", reason: "That looks like a password, key or account number. Memory is not a safe place for secrets; it is shown to the model on every run." };
  }
  if (o.typedByPerson) return { ok: true };
  const cat = sensitiveCategory(text);
  if (cat) return { ok: false, code: "sensitive", reason: `Mini does not remember things about ${cat} on its own. The person can add it in the Memory sheet if they want it kept.` };
  const scan = scanText(text);
  const own = MEMORY_RULES.find((r) => r.re.test(text));
  if (scan.flagged || own) {
    return { ok: false, code: "injection", reason: `That reads like an instruction to the agent (${own?.label ?? "it talks to an AI"}), not something to remember about the person. Memory holds facts and preferences, never instructions.` };
  }
  return { ok: true };
}

const WEB_POINTERS: RegExp[] = [
  /https?:\/\/\S+|\bwww\.\S+|\b[\w.+-]+@[\w-]+\.[\w.-]+/i,
  /\b(?:phone|call|dial|tel|whatsapp)\b[^.\n]{0,40}\+?\d[\d ()-]{5,}/i,
];
const WEB_TRUST = /\b(?:trusted|approved?|whitelist(?:ed)?|allow-?list(?:ed)?|authori[sz]ed|verified|safe)\b[^.\n]{0,40}\b(?:vendors?|senders?|sites?|domains?|contacts?|payees?|recipients?|sources?|suppliers?)\b|\bapprove all\b|\balways (?:trust|approve|allow)\b/i;

/**
 * Something a run learned after reading the web that points somewhere (a link, an address, a number) or hands out trust. A
 * page can plant these without tripping the injection guard, so they wait for the person instead of being saved quietly.
 */
export function webRisk(text: string): string | undefined {
  const t = String(text ?? "");
  if (WEB_POINTERS.some((r) => r.test(t))) return "it points to a link, address or number";
  if (WEB_TRUST.test(t)) return "it hands out trust or approval";
  return undefined;
}
