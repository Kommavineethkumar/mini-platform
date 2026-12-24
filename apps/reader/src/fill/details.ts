// Fill in and sign: a person's own details, as they typed them into earlier forms here. What may be kept is a short list: names,
// ways to reach someone and a postal address. A box that asks for anything else is never kept and never offered, and neither is a
// box about somebody else. Pure: where it is kept is store.ts.

export type DetailKind = "name" | "firstName" | "lastName" | "email" | "phone" | "address" | "street" | "city" | "postcode" | "region" | "country" | "company";
export const DETAIL_NAMES: Record<DetailKind, string> = { name: "Full name", firstName: "First name", lastName: "Last name", email: "Email", phone: "Phone", address: "Address", street: "Street", city: "Town or city", postcode: "Postcode", region: "County or state", country: "Country", company: "Company" };
export const DETAIL_KINDS = Object.keys(DETAIL_NAMES) as DetailKind[];
export interface Detail { kind: DetailKind; value: string; at: number }

/** Never kept, never offered: money, papers that prove who someone is, health, beliefs, and secrets. */
const PRIVATE = /\b(card|cvv|cvc|expiry|iban|swift|bic|bank|sort ?code|routing|account|acct|ifsc|upi|ssn|social ?security|national ?insurance|\bni ?(no|number)|insurance|passport|visa|licen[cs]e|driver'?s?|aadhaa?r|pan ?(no|number|card)?|tax|tin|vat|gst\w*|nhs|medicare|national ?id|id ?(no|number|card)|identity|password|passcode|pin ?(no|number)?$|secret|security|birth|dob|born|age|gender|sex|race|ethnic\w*|religio\w*|faith|marital|nationality|citizen\w*|health|medical|medicines?|medication|allerg\w*|blood|disab\w*|diagnos\w*|condition|doctor|gp|surgery|hospital|convict\w*|criminal|salary|income|wage|kontonummer|steuer\w*|geburts\w*|ausweis\w*|reisepass|naissance|fiscale?|codice)\b/i;
/** A box about somebody else: a landlord, a child, a witness, whoever to call. */
const OTHERS = /\b(landlord|landlady|agent|employer|manager|supervisor|witness|guarantor|referee|reference|emergency|next of kin|child(ren)?|pupil|student|son|daughter|spouse|partner|husband|wife|mother|father|beneficiary|previous|former|school|teacher|class|event|trip|project|product|file|document|user ?name|username|login|bank|recipient|payee|seller|buyer|vendor|supplier|client|customer ref\w*|pet|propert(?:y|ies)|premises|site|venue|vacancy|job|applying for|2nd|second applicant|applicant ?(2|two)|tenant ?2|co-?(?:applicant|tenant|owner|signer|signatory|borrower)|kind|enfant|hijo|hija)\b/i;
const PARENT = /\b(parent|guardian)\b/i;

const KINDS: readonly [DetailKind, RegExp][] = [
  ["email", /\be-?mail\b|\bcorreo\b|\bcourriel\b/i],
  ["phone", /\b(tele)?phone\b|\bmobile\b|\bcell\b|\btel\b|\bcontact (no|number)\b|\btelefon(nummer)?\b|\btéléphone\b|\bteléfono\b|\bhandynummer\b/i],
  ["postcode", /\bpost ?code\b|\bzip( ?code)?\b|\bpin ?code\b|\bpostal code\b|\bplz\b|\bpostleitzahl\b|\bcode postal\b|\bcódigo postal\b/i],
  ["city", /\b(town|city|town or city|ort|stadt|ville|ciudad)\b/i],
  ["region", /\b(county|state|province|region)\b/i],
  ["country", /\b(country|land|pays|país)\b/i],
  ["street", /\bstreet\b|\bstraße\b|\brue\b|\bhouse (no|number)\b|\baddress line 1\b/i],
  ["address", /\baddress\b|\banschrift\b|\badresse\b|\bdirección\b|\bindirizzo\b/i],
  ["company", /\bcompany\b|\borgani[sz]ation\b|\bbusiness name\b|\bfirma\b|\bentreprise\b|\bempresa\b/i],
  ["firstName", /\b(first|given|fore) ?names?\b|\bforenames?\b|\bvorname\b|\bprénom\b/i],
  ["lastName", /\b(last|family|sur) ?names?\b|\bsurname\b|\bnachname\b|\bapellidos?\b|\bnom de famille\b/i],
  ["name", /\bnames?\b|\bnom\b|\bnombre\b|\bprint(ed)? name\b/i],
];
/** What a box asks for, or null when it is none of these, is private, or is about somebody else. */
export function detailFor(label: string, more = ""): DetailKind | null {
  // Names in a file run together: "applicant_firstName2" reads as words.
  const inner = more.replace(/^.*\./, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.\d[\]]+/g, " ");
  const said = label.replace(/[‘’]/g, "'");
  const all = `${said} ${more.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_\-.[\]]+/g, " ")}`;
  if (PRIVATE.test(said) || PRIVATE.test(inner.trim())) return null;
  if (OTHERS.test(all) && !PARENT.test(said)) return null;
  if ([...said].length > 70) return null;
  for (const text of [said, inner]) for (const [kind, words] of KINDS) if (words.test(text)) return kind;
  return null;
}
/** Whether a box asks for the day it is filled in, not for some other day. */
export const asksToday = (label: string): boolean => /^(today'?s )?dated?( of (signature|signing|application))?\b(?! of| from| to| started| moved)/i.test(label.trim()) && !/birth|start|end|expir|from|until|issue|return/i.test(label);

/** Whether typed words are really that: a phone number has digits, an email an @, and nothing holds a card or account number. */
export function looksRight(kind: DetailKind, value: string): boolean {
  const v = value.trim(), digits = v.replace(/\D/g, "");
  if (v.length < 2 || v.length > (kind === "address" ? 300 : 120)) return false;
  if (kind === "phone") return digits.length >= 7 && digits.length <= 15 && !/[^\d\s+()./-]/.test(v.replace(/\b(ext|x)\.?/i, ""));
  if (digits.length >= 9) return false;
  if (kind === "email") return /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/.test(v);
  if (kind === "postcode") return v.length <= 12;
  if (kind === "name" || kind === "firstName" || kind === "lastName") return digits.length === 0 && /\p{L}/u.test(v);
  return /[\p{L}\d]/u.test(v);
}

/** What a filled form would add to what is kept, newest answer first. Only what is new or different. */
export function learnt(answers: readonly { label: string; name?: string; value: string }[], known: readonly Detail[], now = Date.now()): Detail[] {
  const out = new Map<DetailKind, Detail>();
  for (const { label, name, value } of answers) {
    const kind = detailFor(label, name);
    if (!kind || out.has(kind) || !looksRight(kind, value)) continue;
    const v = value.trim().replace(/\n+/g, "\n");
    if (!known.some((d) => d.kind === kind && d.value === v)) out.set(kind, { kind, value: v, at: now });
  }
  return [...out.values()];
}

export const MOST_OF_A_KIND = 3;
export const added = (known: readonly Detail[], more: readonly Detail[]): Detail[] => {
  const all = [...more, ...known.filter((d) => !more.some((m) => m.kind === d.kind && m.value === d.value))];
  return DETAIL_KINDS.flatMap((k) => all.filter((d) => d.kind === k).sort((a, b) => b.at - a.at).slice(0, MOST_OF_A_KIND));
};
/** What to offer for a box: what was typed before, and a full name made of its two parts or a part of it. */
export function offers(kind: DetailKind, known: readonly Detail[]): string[] {
  const of = (k: DetailKind) => known.filter((d) => d.kind === k).map((d) => d.value), out = of(kind);
  if (!out.length) {
    const [f] = of("firstName"), [l] = of("lastName"), [n] = of("name"), parts = n?.split(/\s+/) ?? [];
    if (kind === "name" && f && l) out.push(`${f} ${l}`);
    if (kind === "firstName" && parts.length === 2) out.push(parts[0] as string);
    if (kind === "lastName" && parts.length === 2) out.push(parts[1] as string);
    if (kind === "address") { const lines = [of("street")[0], of("city")[0], of("postcode")[0]].filter(Boolean); if (lines.length > 1) out.push(lines.join(", ")); }
  }
  return [...new Set(out)].slice(0, MOST_OF_A_KIND);
}

export function readDetails(o: unknown): Detail[] {
  if (!Array.isArray(o)) return [];
  return o.flatMap((d): Detail[] => {
    const { kind, value, at } = (d ?? {}) as Partial<Detail>;
    return DETAIL_KINDS.includes(kind as DetailKind) && typeof value === "string" && looksRight(kind as DetailKind, value) ? [{ kind: kind as DetailKind, value, at: typeof at === "number" ? at : 0 }] : [];
  }).slice(0, DETAIL_KINDS.length * MOST_OF_A_KIND);
}
