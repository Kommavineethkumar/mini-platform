// Words as Capital keeps and shows them: on one line, and cut to size without damage to a letter or an emoji. Pure, no imports.

/** Invisible and direction-changing characters, but for the two joiners: Hindi, Persian and family emoji are written with those. */
export const HIDDEN = /(?![\u200c\u200d])[\p{Cc}\p{Cf}]/gu;
/** The first `max` characters of a text, never with half of an emoji at the end: Mini stores no text that has one. */
export const cut = (s: string, max: number): string => (s.length <= max ? s : s.slice(0, max).replace(/[\ud800-\udbff]$/, ""));
/** One line of plain words. */
export const oneLine = (v: unknown, max: number): string => cut((typeof v === "string" ? v : "").replace(HIDDEN, " ").replace(/\s+/g, " ").trim(), max);
/** A text as searches compare it: any case, and Latin and Greek letters without their accents ("Café", "İstanbul", "Straße"). In other scripts a mark is part of the letter and stays. */
export const fold = (s: string): string => /^[\x00-\x7f]*$/.test(s) ? s.toLowerCase()
  : s.normalize("NFD").replace(/([\p{Script=Latin}\p{Script=Greek}])\p{Mn}+/gu, "$1").normalize("NFC").toLowerCase().replace(/ı/g, "i").replace(/ß/g, "ss").replace(/ς/g, "σ");
