// What kind of record a table keeps, as one word two apps made by different people both arrive at: "customer" for a table `customers`
// here and one `clients` there. The word goes in the manifest (`sharedData[].record.kind`, developer/shared-data.md), and an app that
// calls `mini.records("customer")` finds every app with it. The host compares the words as they are, so all the judgement is here, at
// build time. Pure.

/** Different words people use for the same thing. Only ones that are never two things in one app: a lead is not yet a customer. */
const SAME: Record<string, string> = {
  client: "customer",
  people: "person",
  staff: "person",
  "staff-member": "person",
  employee: "person",
  colleague: "person",
  teammate: "person",
  "team-member": "person",
  vendor: "supplier",
  applicant: "candidate",
  prospect: "lead",
  todo: "task",
  "to-do": "task",
  reservation: "booking",
  car: "vehicle",
  "stock-item": "product",
  "inventory-item": "product",
};
/** A table called this says nothing about what is in it: its words for one of them do. */
const VAGUE = new Set(["item", "entry", "record", "row", "data", "list", "thing", "main", "table", "log"]);
/** Says nothing about what is kept, so it is no name to agree on. */
export const vagueKind = (kind: string): boolean => VAGUE.has(kind);
/** The other words for a kind that mean just the same: "customer" → "customer", "client". None for people, who are each called what they are. */
export const otherWords = (kind: string): string[] => {
  const others = kind === "person" ? [] : Object.keys(SAME).filter((w) => SAME[w] === kind);
  return others.length ? [kind.replace(/-/g, " "), ...others.map((w) => (w === "to-do" ? w : w.replace(/-/g, " ")))] : [];
};
const KEEPS_S = /(?:ss|us|is|news|series|species)$/;

const single = (word: string): string => {
  if (KEEPS_S.test(word)) return word;
  if (/[^aeiou]ies$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(?:ch|sh|x|ss|zz)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") && word.length > 2 ? word.slice(0, -1) : word;
};

/** The kind said by `words` ("Purchase orders", "purchaseOrders" → "purchase-order"), or "" when no letter of it can be in an id. */
export function kindOf(words: string): string {
  const parts = words
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/ı/g, "i")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const last = parts.pop();
  if (!last) return "";
  const joined = [...parts, single(last)].join("-");
  const kind = SAME[joined] ?? SAME[[...parts, last].join("-")] ?? joined;
  return /^[a-z][a-z0-9-]{0,39}$/.test(kind) ? kind : "";
}

/** The kind of a table: its own name first, which stays when a person renames what they see; then its words for one of them. */
export function tableKind(table: { name: string; one: string }): string {
  const named = kindOf(table.name);
  return named && !VAGUE.has(named) ? named : kindOf(table.one) || named;
}

/** A kind in words, for a sentence: "stock item", "stock items". */
export function kindWords(kind: string): { one: string; many: string } {
  const one = kind.replace(/-/g, " ");
  if (one === "person") return { one, many: "people" };
  const many = /[^aeiou]y$/.test(one) ? `${one.slice(0, -1)}ies` : /(?:s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`;
  return { one, many };
}
