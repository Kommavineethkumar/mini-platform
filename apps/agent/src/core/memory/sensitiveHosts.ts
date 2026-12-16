// Sites Mini never remembers from, whatever the person has listed (docs/DECISIONS.md D17, "Memory skips sensitive sites").
//
// A run that read a bank, a health portal, a tax or insurance account or a government sign-in saves nothing: not quietly,
// not as a proposal, and not as the short record of a finished task. The person's own "Sites to never remember from" list
// (`hostIsNever`) sits beside this and adds to it; this one needs no setting, because the harm of a bank balance landing in
// memory is not something to opt in to avoid.
//
// A host name is all a run keeps of the sites it read, so this works on the name alone: a small bundled list of well-known
// names, the words account portals put in their names (`mychart.`, `netbanking.`), and the domains governments and the
// new bank, insurance, tax and health top-level names are reserved to. It errs towards saving nothing: a site that is
// wrongly taken for a sensitive one only costs a memory, and the person can still tell Mini the thing themselves.

export type SensitiveKind = "banking" | "health" | "tax" | "insurance" | "government";

/** The plain word for each kind, as the refusal says it ("a banking site"). */
export const SENSITIVE_WORD: Record<SensitiveKind, string> = {
  banking: "banking",
  health: "health",
  tax: "tax",
  insurance: "insurance",
  government: "government",
};

/** Well-known sites by kind. A name here covers itself and every site under it (`secure.chase.com`). */
const KNOWN: Record<Exclude<SensitiveKind, "government">, readonly string[]> = {
  banking: [
    "chase.com", "wellsfargo.com", "citi.com", "citibank.com", "capitalone.com", "americanexpress.com", "discover.com",
    "usbank.com", "pnc.com", "td.com", "ally.com", "schwab.com", "fidelity.com", "vanguard.com", "etrade.com",
    "robinhood.com", "paypal.com", "venmo.com", "wise.com", "revolut.com", "monzo.com", "chime.com", "sofi.com",
    "hsbc.com", "hsbc.co.uk", "barclays.co.uk", "barclays.com", "natwest.com", "santander.com", "santander.co.uk",
    "ing.com", "rbc.com", "rbcroyalbank.com", "bmo.com", "scotiabank.com", "sbi.co.in", "onlinesbi.sbi", "kotak.com",
    "paytm.com", "phonepe.com",
  ],
  health: [
    "nhs.uk", "kp.org", "kaiserpermanente.org", "followmyhealth.com", "athenahealth.com", "zocdoc.com", "teladoc.com",
    "onemedical.com", "questdiagnostics.com", "labcorp.com", "practo.com",
  ],
  tax: ["turbotax.com", "hrblock.com", "taxact.com", "taxslayer.com", "freetaxusa.com", "jacksonhewitt.com", "cleartax.in"],
  insurance: [
    "geico.com", "progressive.com", "statefarm.com", "allstate.com", "libertymutual.com", "nationwide.com", "farmers.com",
    "usaa.com", "metlife.com", "anthem.com", "aetna.com", "cigna.com", "humana.com", "unitedhealthcare.com", "uhc.com",
    "bcbs.com", "licindia.in",
  ],
};

/** Words a sign-in portal puts in a name label, by kind. A label that equals one (or starts with `bankof` / ends with `bank`) counts. */
const LABELS: Record<"banking" | "health", ReadonlySet<string>> = {
  banking: new Set(["bank", "banking", "netbanking", "onlinebanking", "ebanking", "ibanking", "mybank", "ebank"]),
  health: new Set(["mychart", "myhealth", "patient", "patients", "patientportal", "healthportal", "myhealthrecord"]),
};

/** Top-level names reserved to one kind of site (`.bank`, `.insurance`, `.tax`). */
const TLDS: ReadonlyMap<string, SensitiveKind> = new Map<string, SensitiveKind>([
  ["bank", "banking"],
  ["insurance", "insurance"],
  ["tax", "tax"],
  ["health", "health"],
  ["healthcare", "health"],
  ["med", "health"],
  ["gov", "government"],
  ["mil", "government"],
]);

/** The label before a two-letter country name that governments use (`gov.uk`, `gob.mx`, `go.jp`, `gouv.fr`, `gc.ca`). */
const GOVERNMENT_SECOND_LABELS: ReadonlySet<string> = new Set(["gov", "gob", "gouv", "gv", "go", "govt", "nic", "gc"]);

const norm = (host: string) => host.trim().toLowerCase().replace(/\.$/, "").replace(/^www\./, "");

const under = (host: string, name: string) => host === name || host.endsWith(`.${name}`);

/**
 * What kind of sensitive site `host` is, or undefined when it is none we know of. A bare host name (`secure.chase.com`), not
 * a URL; a blank or unusual one is simply not sensitive. Pure.
 */
export function sensitiveSiteKind(host: string): SensitiveKind | undefined {
  const h = norm(host);
  if (!h || h.length > 253) return undefined;
  const labels = h.split(".");
  const tld = labels[labels.length - 1] ?? "";
  const reserved = labels.length > 1 ? TLDS.get(tld) : undefined;
  if (reserved) return reserved;
  // gov.uk, gob.mx, go.jp, gouv.fr, gc.ca: the second label from the end names a government under a country's name.
  if (labels.length >= 3 && tld.length === 2 && GOVERNMENT_SECOND_LABELS.has(labels[labels.length - 2] ?? "")) return "government";
  for (const kind of Object.keys(KNOWN) as (keyof typeof KNOWN)[]) {
    if (KNOWN[kind].some((name) => under(h, name))) return kind;
  }
  // The labels in front of the top-level name: `netbanking.example.org`, `hdfcbank.com`, `mychart.example.org`.
  const names = labels.slice(0, -1);
  if (names.some((l) => LABELS.banking.has(l) || (l.startsWith("bankof") && l.length > 6) || (l.endsWith("bank") && l.length > 6))) return "banking";
  if (names.some((l) => LABELS.health.has(l) || l.startsWith("mychart"))) return "health";
  return undefined;
}

/** The first of `hosts` that is a sensitive site, with its kind. */
export function firstSensitiveSite(hosts: readonly string[] | undefined): { host: string; kind: SensitiveKind } | undefined {
  for (const host of hosts ?? []) {
    const kind = sensitiveSiteKind(host);
    if (kind) return { host, kind };
  }
  return undefined;
}
