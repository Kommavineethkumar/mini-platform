// What leaves the Agent as a file about a run (Export trace, the file to replay) goes through here: passwords, keys, sign-in
// tokens, card and account numbers are taken out wherever they stand, in a field, in a sentence or in JSON kept as text.
// Lexical, like everything in memory/safety.ts: a needless `[REDACTED]` costs a reader one value, a miss costs the person.
//
// How a secret looks is not enough: "sunshine" is a password too. So the run is read twice. First for where a secret is given
// away (`secretsIn`): a field or a page's box called a password, a sentence that says what it is, a question that asks for it.
// Then every place that value stands is emptied, whatever it looks like there.
import { PRIVATE_KEY, redactSecrets } from "./memory/safety";
import { luhn } from "./stain-number";

export const HIDDEN = "[REDACTED]";

/** A field whose value is a secret whatever it looks like. */
const SECRET_FIELD = /(authorization|cookie|set-cookie|password|passwd|passphrase|passcode|pwd|secret|credentials?|api[_-]?key|access[_-]?token|refresh[_-]?token|private[_-]?key|token|cvv|cvc|pin(?:[_-]?code)?|(?:door|gate|alarm|access|unlock|security|recovery|backup)[_-]?code|card[_-]?(?:number|no)|account[_-]?(?:number|no)|iban|ssn|otp)$/i;
/** `pin` ends other words, and a count of tokens is no token. */
const NOT_SECRET_FIELD = /(?:spin|(?:input|output|max|total|cached|cache\w*|used)[_-]?tokens?)$/i;
const isSecretField = (key: string): boolean => SECRET_FIELD.test(key) && !NOT_SECRET_FIELD.test(key);

/** What people call a secret, in the languages Mini is used in most. */
const NOUN = "pass\\s?words?|pass\\s?codes?|pass\\s?phrases?|passwd|pwd|pin(?:[ -]?(?:code|number))?|(?:door|gate|alarm|access|entry|lock|unlock|safe|security|recovery|backup|wi-?fi)[ -]?(?:code|key)|secret (?:word|answer)"
  + "|passwort|kennwort|zugangscode|contraseñas?|clave|mots? de passe|code (?:secret|d['’]accès)|senhas?|palavra-passe|parola d['’]ordine|wachtwoord|hasło|пароль|пин-?код|şifre|parola|密码|密碼|暗証番号|パスワード|비밀번호|पासवर्ड|கடவுச்சொல்|كلمة (?:المرور|السر)|סיסמה|סיסמא|mật khẩu|kata sandi";
const EDGE_L = "(?<![\\p{L}\\p{N}])", EDGE_R = "(?![\\p{L}\\p{N}])";
/** Every private key in a text, whole or cut before its end. */
const PRIVATE_KEYS = new RegExp(PRIVATE_KEY.source, "g");
/** A name for a box, a field or a question: it asks for a secret. */
const ASKS = new RegExp(`${EDGE_L}(?:${NOUN}|one[- ]time code|verification code|cvv|cvc)${EDGE_R}`, "iu");
/** Up to a few words between the noun and what it is: "the password for the shop is …". */
const FOR = "(?:\\s+(?:for|of|to|on|at|in|für|para|pour|per|voor|del|de|du|da)\\s+[^.\\n:=\"“”]{1,40}?)?";
const IS = "(?:\\s*(?:[:=]|->|→|：)\\s*[*_]{0,2}\\s*|\\s+(?:is|was|are|to|ist|lautet|es|est|é|è|jest|adalah|là|है|は)(?:\\s+now|\\s+still|\\s+just)?\\s*:?\\s+)";
/** Marks around the noun: `"password": …`, `**Password:** …`. */
const MARK = "[\"'”’*_`]{0,2}";
const QUOTED = "[\"'“‘«„`]([^\"'”’»“`\\n]{2,60})[\"'”’»“`]";
const SAID: readonly RegExp[] = [
  new RegExp(`${EDGE_L}(?:${NOUN})${EDGE_R}${MARK}${FOR}(?:${IS}|\\s+)${QUOTED}`, "giu"),
  new RegExp(`${EDGE_L}(?:${NOUN})${EDGE_R}${MARK}${FOR}${IS}([^\\s"'“‘«„\`]\\S{2,60})`, "giu"),
  // "Use the password sunshine42": a word straight after it counts when it is no ordinary word.
  new RegExp(`${EDGE_L}(?:${NOUN})\\s+(?=\\S*[\\p{N}@#$%^&*!_])([^\\s"'“‘«„\`:=]\\S{3,60})`, "giu"),
];
/** What a sentence says of a password, and is none. */
const ORDINARY = new Set(("the a an it its is are was not no yes true false none null undefined and or for from with your you my our this that these those there here required needed necessary optional missing empty blank wrong incorrect correct invalid valid " +
  "right same different new old changed updated reset saved stored kept hidden shown sent set unset expired weak strong secure safe unsafe secret private unknown known forgotten lost ready protected encrypted locked unlocked " +
  "too very now still again also only just at least in on to be been being must should will would can cannot could what when where which who how please asked entered typed filled redacted password passwords passcode code codes pin number string text value field input box form login user username email name account " +
  "characters letters digits long short nicht falsch richtig erforderlich leer neu incorrecta correcta obligatoria incorrect obligatoire errada correta").split(" "));
const trimmed = (v: string): string => v.trim().replace(/^[\s"'“‘«„`(<[]+|[\s"'”’»“`)>\],.;:!?…]+$/gu, "");
/** Whether a value that was given away can be looked for elsewhere without emptying half the file. */
const findable = (v: string): boolean => v.length >= 4 && v.length <= 200 && !ORDINARY.has(v.toLowerCase()) && !v.includes(HIDDEN);

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const LABELS = ["label", "name", "field", "placeholder", "title", "question", "prompt", "key", "type", "kind", "autocomplete"];
const VALUES = ["value", "text", "answer", "content", "input"];
const asksFor = (o: Record<string, unknown>): boolean => LABELS.some((k) => typeof o[k] === "string" && (o[k] as string).length <= 200 && ASKS.test(o[k] as string));
/** A box in a page's outline (`- textbox "Password" [ref=e12]`): what is typed into it is a secret. */
const BOX = /(?:textbox|input|searchbox|field)\b[^\n"]*"([^"\n]{1,120})"[^\n]*?\[ref=([\w-]+)\]/gi;

/** Every value in a run that is given away as a secret somewhere in it. */
export function secretsIn(value: unknown): string[] {
  const found = new Set<string>(), boxes = new Set<string>();
  const add = (v: unknown) => { const t = typeof v === "number" ? String(v) : typeof v === "string" ? trimmed(v) : ""; if (findable(t)) found.add(t); };
  const every = (v: unknown): void => { if (typeof v === "string" || typeof v === "number") add(v); else if (Array.isArray(v)) v.forEach(every); else if (isRecord(v)) Object.values(v).forEach(every); };
  const parsed = (s: string): unknown => { if (/^\s*[[{]/.test(s)) try { return JSON.parse(s); } catch { /* plain text */ } return undefined; };
  // The boxes first: what is typed may stand before the page that names them.
  const outline = (v: unknown): void => {
    if (typeof v === "string") { for (const m of v.matchAll(BOX)) if (ASKS.test(m[1] ?? "")) boxes.add(m[2] ?? ""); }
    else if (Array.isArray(v)) v.forEach(outline); else if (isRecord(v)) Object.values(v).forEach(outline);
  };
  outline(value);
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      const json = parsed(v);
      if (json && typeof json === "object") { walk(json); return; }
      for (const re of SAID) for (const m of v.matchAll(re)) add(m[1]);
      return;
    }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (!isRecord(v)) return;
    const box = typeof v.ref === "string" && boxes.has(v.ref) || asksFor(v);
    for (const [k, x] of Object.entries(v)) {
      if (isSecretField(k)) every(x);
      else { if (box && VALUES.includes(k) && String(x).length <= 60 && String(x).trim().split(/\s+/).length <= 4) add(x); walk(x); }
    }
  };
  walk(value);
  return [...found];
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
/** One pattern for all of them, longest first, each as a whole word and also as it stands in an address. */
function anyOf(words: readonly string[]): RegExp | undefined {
  const all = [...new Set(words.flatMap((w) => { const t = w.trim(); return t.length < 2 ? [] : [t, encodeURIComponent(t), encodeURIComponent(t).replace(/%20/g, "+")]; }))].sort((a, b) => b.length - a.length);
  return all.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${all.map(escaped).join("|")})(?![\\p{L}\\p{N}])`, "giu") : undefined;
}

export interface Hide {
  /** Values to take out wherever they stand: `secretsIn` the whole run, and what the person asked for. */
  words?: readonly string[];
  /** Swap mail addresses, phone numbers and home folders for made-up ones, the same one each time. */
  contacts?: boolean;
}

export const EMAIL = /(?<![\w.+-])[\w.+-]{1,64}@(?:[\w-]+\.)+[a-z]{2,}(?![\w-])/gi;
export const PHONE = /(?<![\w./:+-])(?:\+\d{1,3}[ .-]?(?:\(\d{1,4}\)[ .-]?)?\d(?:[ .-]?\d){6,12}|\(\d{2,4}\)[ .-]?\d{3}[ .-]?\d{3,4}|\d{3}[-.]\d{3}[-.]\d{4})(?![\w-])/g;
export const HOME = /((?:\/Users|\/home|[A-Z]:\\+Users)[\\/]+)([^\\/\s"':]+)/g;
const PHONE_FIELD = /(?:phone|mobile|tel|telephone|whatsapp)$/i;
const PLACE_FIELD = /(?:street|postcode|postal_?code|zip(?:_?code)?|home_?address|birth_?(?:day|date)|date_?of_?birth|dob)$/i;

/** Made-up stand-ins, so that two mentions of one person still agree. */
function standIns() {
  const seen = new Map<string, string>();
  const of = (key: string, make: (n: number) => string, kind: string) => {
    const k = `${kind}:${key}`;
    let v = seen.get(k);
    if (!v) { v = make([...seen.keys()].filter((x) => x.startsWith(`${kind}:`)).length + 1); seen.set(k, v); }
    return v;
  };
  const phone = (m: string) => of(m.replace(/\D/g, "").slice(-9), (n) => `+1 555 01${String(n % 100).padStart(2, "0")}`, "phone");
  return {
    phone, count: () => seen.size,
    text: (s: string) => s
      .replace(EMAIL, (m) => (/@example\.(?:com|org|net)$|\.example$/i.test(m) ? m : of(m.toLowerCase(), (n) => `person${n}@example.com`, "mail")))
      .replace(PHONE, phone)
      .replace(HOME, (_m, at: string, name: string) => (/^(?:shared|public|someone)$/i.test(name) ? `${at}${name}` : `${at}${of(name, () => "someone", "home")}`)),
  };
}

interface Hider { value(v: unknown): unknown; /** The same for a text that is not read as JSON. */ plain(text: string): string; /** How many contact details were swapped, each person's once. */ swapped(): number }

/** Takes the secrets out of the values it is given. One for a whole file, so that stand-ins agree across it. */
export function hider(o: Hide = {}): Hider {
  const known = anyOf(o.words ?? []), people = o.contacts ? standIns() : undefined;
  const text = (raw: string): string => {
    // Tool outputs often hold a second layer of JSON: its fields are read as fields, and it stays JSON.
    if (/^\s*[[{]/.test(raw)) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return JSON.stringify(value(parsed));
      } catch { /* plain text */ }
    }
    return plain(raw);
  };
  const plain = (raw: string): string => {
    let t = known ? raw.replace(known, HIDDEN) : raw;
    t = t.replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, `$1${HIDDEN}@`)
      .replace(PRIVATE_KEYS, HIDDEN)
      .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, `$1 ${HIDDEN}`)
      .replace(/\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]+)\b/g, HIDDEN)
      .replace(/((?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token)["']?\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s&,;]+)/gi, `$1${HIDDEN}`);
    for (const re of SAID) t = t.replace(re, (m: string, said: string) => { const w = trimmed(said); return !w || ORDINARY.has(w.toLowerCase()) || w.includes(HIDDEN) || HIDDEN.includes(w) ? m : m.replace(w, HIDDEN); });
    const rest = redactSecrets(t);
    t = rest.count ? rest.text.replaceAll("[redacted]", HIDDEN) : t;
    return people ? people.text(t) : t;
  };
  const value = (v: unknown): unknown => {
    if (typeof v === "string") return text(v);
    if (typeof v === "number") return isCard(v) ? HIDDEN : v;
    if (Array.isArray(v)) return v.map(value);
    if (!isRecord(v)) return v;
    const box = asksFor(v);
    return Object.fromEntries(Object.entries(v).map(([key, val]) => {
      const plain = typeof val === "string" || typeof val === "number";
      if (isSecretField(key) && val !== null && val !== undefined && typeof val !== "boolean") return [key, HIDDEN];
      if (box && VALUES.includes(key) && typeof val === "string" && val.trim()) return [key, HIDDEN];
      if (people && plain && PHONE_FIELD.test(key) && /\d{4}/.test(String(val))) return [key, people.phone(String(val))];
      if (people && plain && PLACE_FIELD.test(key) && String(val).trim()) return [key, HIDDEN];
      return [key, value(val)];
    }));
  };
  return { value, plain, swapped: () => people?.count() ?? 0 };
}

/** A card number kept as a number. A time in milliseconds has 13 digits, so those are left alone. */
const isCard = (n: number): boolean => Number.isSafeInteger(n) && n >= 1e13 && n < 1e19 && luhn(String(n));

/** The value with every secret in it replaced by `[REDACTED]`: `words` are taken out too, wherever they stand. Never changes what it is given. */
export const redactRun = (value: unknown, words: readonly string[] = secretsIn(value)): unknown => hider({ words }).value(value);

/** A text with its secrets hidden in place: as many lines as before, so that a line keeps its number. */
export function linesHidden(text: string): string {
  const h = hider({ words: secretsIn(text) });
  // A private key is more lines than one: it is taken out first, and its lines stay as empty ones.
  const whole = text.replace(PRIVATE_KEYS, (m) => HIDDEN + "\n".repeat(m.split("\n").length - 1));
  return whole.split("\n").map((l) => h.plain(l)).join("\n");
}

/** How many secrets were taken out of a redacted value. */
export const hiddenIn = (value: unknown): number => (JSON.stringify(value) ?? "").split(HIDDEN).length - 1;
