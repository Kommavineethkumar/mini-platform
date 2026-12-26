// Fill in and sign: the words put on a page are set in Helvetica, which every PDF reader has without it being in the file. This
// is what it can write (Latin letters of Europe and Türkiye) and how wide each letter is, so lines break here as they do there.
// Anything else (Tamil, Hindi, Japanese, Arabic, ₹) is drawn as pictures of its letters (glyphs.ts).

const ASCII = "278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584".split(" ").map(Number);
const HIGH = "278 333 556 556 556 556 260 556 333 737 370 556 584 333 737 333 400 584 333 333 333 556 537 278 333 333 365 556 834 834 834 611 667 667 667 667 667 667 1000 722 667 667 667 667 278 278 278 278 722 722 778 778 778 778 778 584 778 722 722 722 722 667 667 611 556 556 556 556 556 556 889 500 556 556 556 556 278 278 278 278 556 556 556 556 556 556 556 584 611 556 556 556 556 500 556 500".split(" ").map(Number);
/** The characters of the Windows set that are not where Unicode has them: letter, code, width. */
const WINDOWS: readonly [string, number, number][] = [["€", 128, 556], ["‚", 130, 222], ["ƒ", 131, 556], ["„", 132, 333], ["…", 133, 1000], ["†", 134, 556], ["‡", 135, 556], ["ˆ", 136, 333], ["‰", 137, 1000], ["Š", 138, 667], ["‹", 139, 333], ["Œ", 140, 1000], ["Ž", 142, 611], ["‘", 145, 222], ["’", 146, 222], ["“", 147, 333], ["”", 148, 333], ["•", 149, 350], ["–", 150, 556], ["—", 151, 1000], ["˜", 152, 333], ["™", 153, 1000], ["š", 154, 500], ["›", 155, 333], ["œ", 156, 944], ["ž", 158, 500], ["Ÿ", 159, 667]];

const MARKS: Record<string, string> = { "́": "acute", "̌": "caron", "̨": "ogonek", "̇": "dotaccent", "̋": "hungarumlaut", "̆": "breve", "̄": "macron", "̊": "ring" };
const ODD: Record<string, [string, number]> = { "Ł": ["Lslash", 556], "ł": ["lslash", 222], "Đ": ["Dcroat", 722], "đ": ["dcroat", 556], "ı": ["dotlessi", 278], "ď": ["dcaron", 643], "ľ": ["lcaron", 299], "ť": ["tcaron", 317], "ī": ["imacron", 278], "Ş": ["Scedilla", 667], "ş": ["scedilla", 500], "Ș": ["Scommaaccent", 667], "ș": ["scommaaccent", 500], "Ț": ["Tcommaaccent", 611], "ț": ["tcommaaccent", 278], "Ģ": ["Gcommaaccent", 778], "ģ": ["gcommaaccent", 556], "Ķ": ["Kcommaaccent", 667], "ķ": ["kcommaaccent", 500], "Ļ": ["Lcommaaccent", 556], "ļ": ["lcommaaccent", 222], "Ņ": ["Ncommaaccent", 722], "ņ": ["ncommaaccent", 556], "Ŗ": ["Rcommaaccent", 722], "ŗ": ["rcommaaccent", 333] };
const EXTRA = "ĂăĀāĄąĆćČčĎĚěĖėĒēĘęĞğİĪĮįĹĺĽŃńŇňŐőŌōŔŕŘřŚśŤŰűŪūŲųŮůŹźŻż";

interface Glyph { width: number; code?: number; name?: string }
const GLYPHS = new Map<string, Glyph>();
ASCII.forEach((width, i) => { GLYPHS.set(String.fromCharCode(32 + i), { width, code: 32 + i }); });
HIGH.forEach((width, i) => { GLYPHS.set(String.fromCharCode(160 + i), { width, code: 160 + i }); });
for (const [c, code, width] of WINDOWS) GLYPHS.set(c, { width, code });
for (const c of EXTRA) { const [base = "", mark = ""] = c.normalize("NFD"); GLYPHS.set(c, { width: GLYPHS.get(base)?.width ?? 556, name: base + (MARKS[mark] ?? "") }); }
for (const [c, [name, width]] of Object.entries(ODD)) GLYPHS.set(c, { width, name });
const EXTRAS = [...GLYPHS].flatMap(([char, g]) => (g.name ? [{ char, name: g.name, width: g.width }] : []));

/** The letters outside the Windows set get the codes the form of these small fonts leaves free: 1 to 31, then others as they come. */
export const extraLetters = (): readonly { char: string; name: string; width: number }[] => EXTRAS;
export const canWrite = (text: string): boolean => [...text.normalize("NFC")].every((c) => GLYPHS.has(c));
/** Whether every letter is in the Windows set, which the fonts inside most forms hold. */
export const isPlain = (text: string): boolean => [...text.normalize("NFC")].every((c) => c === "\n" || GLYPHS.get(c)?.code !== undefined);
export const codeOf = (char: string): number | undefined => GLYPHS.get(char)?.code;
/** How wide the text is at size 1. */
export const widthOf = (text: string): number => [...text.normalize("NFC")].reduce((n, c) => n + (GLYPHS.get(c)?.width ?? 556), 0) / 1000;
