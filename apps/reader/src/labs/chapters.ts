// "Chapter 7" of a thesis is the part headed "7 Results"; "a Chapter 7 case" in a contract is the US bankruptcy code's, and has
// nothing to do with clause 7. Which one a PDF means, for references.ts. Pure: no imports.

/** The chapters of the bankruptcy code that people file under. */
const LAW = new Set(["7", "9", "11", "12", "13", "15"]);
const LAW_AFTER = /^[\s-]*(?:U\.?S\.?\s+)?(?:bankruptc(?:y|ies)|cases?(?!\s+stud)|filings?|proceedings?|petitions?|trustees?|plans?|debtors?|reorgani[sz]ations?|restructurings?|liquidations?|relief|protection|creditors?)\b/i;
const LAW_BEFORE = /\b(?:an?|any|under|voluntary|involuntary|(?:fil(?:e|es|ed|ing)|petition(?:s|ed|ing)?)(?:\s+for)?|enter(?:s|ed|ing)?(?:\s+into)?)\s+$/i;
/** "Chapter 7 or Chapter 11 case": the word that says so may come after the next one. */
const AND_ANOTHER = /^\s*(?:,\s*(?:and|or)?|and|or|and\/or)\s*(?:chapter\s+)?\d{1,2}\b(?!\.\d)/i;

/** Whether "Chapter `n`" between these words is the bankruptcy code's. */
export function chapterOfLaw(before: string, n: string, after: string): boolean {
  if (!LAW.has(n)) return false;
  let rest = after;
  for (let i = 0; i < 4; i++) {
    const m = AND_ANOTHER.exec(rest);
    if (!m) break;
    rest = rest.slice(m[0].length);
  }
  return LAW_AFTER.test(rest) || LAW_BEFORE.test(before);
}

/** Words a contract says of itself. */
const CONTRACT = /\b[Tt]his (?:[A-Z]\p{L}+ ){0,2}(?:Agreement|Contract|Deed|Lease|Licen[cs]e|Indenture|Mortgage|Guarant(?:y|ee)|Undertaking)\b|\bTHIS (?:\p{Lu}+ ){0,2}(?:AGREEMENT|CONTRACT|DEED|LEASE|LICEN[CS]E|INDENTURE)\b|\b(?:hereto|hereunder|hereof|hereinafter)\b/u;

/** What the document calls its own numbered parts, read passage by passage. */
export function chapterSigns() {
  let clauses = false;
  const chapters = new Set<string>();
  return {
    /** `names`: the labels the passage refers to ("Chapter 4", "Clause 12.1"), worked out only when it could have some. */
    read(text: string, names: () => readonly string[]) {
      if (!clauses && CONTRACT.test(text)) clauses = true;
      if (!/chapter|clause|section|article|§/i.test(text)) return;
      for (const name of names()) {
        const [kind = "", n = ""] = name.split(" ");
        if (kind === "Chapter") { if (!LAW.has(n)) chapters.add(n); }
        // A thesis has its Section 4.2 and its Chapter 4, but no Section 4.
        else if (kind === "Clause" || ((kind === "Section" || kind === "Article") && /^\d+$/.test(n))) clauses = true;
      }
    },
    /** Whether a part headed with a number alone may be called a chapter: nothing says the parts are clauses, or the document
     *  itself speaks of at least two of its `parts` as chapters, and not of ones the bankruptcy code has too. */
    chapters: (parts: ReadonlySet<string>): boolean => !clauses || [...chapters].filter((n) => parts.has(n)).length >= 2,
  };
}
