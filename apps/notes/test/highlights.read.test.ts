// Highlights from other tools as they are read: Kindle's clippings in several languages with what was changed later, and the
// tables and JSON of Readwise, Instapaper and Hypothesis. Made-up files in the shapes these tools write.
import { describe, expect, it } from "vitest";
import type { BroughtFile } from "@mini/bring/drop";
import { kindleTime, readKindle } from "../src/highlights/kindle";
import { authorName, workKey, worksOf } from "../src/highlights/model";
import { areHighlights, readHighlights, readText } from "../src/highlights/read";

const clip = (title: string, meta: string, words: string): string => `${title}\r\n- ${meta}\r\n\r\n${words}\r\n==========\r\n`;
const file = (name: string, data: BlobPart): BroughtFile => ({ file: new File([data], name), path: name });
const utf16 = (s: string): Uint8Array<ArrayBuffer> => { const out = new Uint8Array(2 + s.length * 2); out.set([0xff, 0xfe]); for (let i = 0; i < s.length; i++) { out[2 + i * 2] = s.charCodeAt(i) & 255; out[3 + i * 2] = s.charCodeAt(i) >> 8; } return out; };
const DUNE = "Dune (Herbert, Frank)", FEAR = "Fear is the mind-killer.";

describe("My Clippings.txt", () => {
  const at = new Date(2019, 2, 3, 20, 24, 11).getTime();
  const languages: [string, string, string][] = [
    ["English", "Your Highlight on page 12 | location 170-172 | Added on Sunday, March 3, 2019 8:24:11 PM", "Your Note on page 12 | location 172 | Added on Sunday, March 3, 2019 8:25:00 PM"],
    ["an old Kindle", "Highlight on Page 12 | Loc. 170-72  | Added on Sunday, March 03, 2019, 08:24:11 PM", "Note on Page 12 | Loc. 172  | Added on Sunday, March 03, 2019, 08:25 PM"],
    ["German", "Ihre Markierung auf Seite 12 | Position 170-172 | Hinzugefügt am Sonntag, 3. März 2019 20:24:11", "Ihre Notiz auf Seite 12 | Position 172 | Hinzugefügt am Sonntag, 3. März 2019 20:25:00"],
    ["Spanish", "Tu subrayado en la página 12 | posición 170-172 | Añadido el domingo, 3 de marzo de 2019 20:24:11", "Tu nota en la página 12 | posición 172 | Añadido el domingo, 3 de marzo de 2019 20:25:00"],
    ["French", "Votre surlignement sur la page 12 | emplacement 170-172 | Ajouté le dimanche 3 mars 2019 20:24:11", "Votre note sur la page 12 | emplacement 172 | Ajouté le dimanche 3 mars 2019 20:25:00"],
    ["Italian", "La tua evidenziazione a pagina 12 | posizione 170-172 | Aggiunto in data domenica 3 marzo 2019 20:24:11", "La tua nota a pagina 12 | posizione 172 | Aggiunto in data domenica 3 marzo 2019 20:25:00"],
    ["Portuguese", "Seu destaque na página 12 | posição 170-172 | Adicionado: domingo, 3 de março de 2019 20:24:11", "Sua nota na página 12 | posição 172 | Adicionado: domingo, 3 de março de 2019 20:25:00"],
    ["Dutch", "Uw markering op pagina 12 | locatie 170-172 | Toegevoegd op zondag 3 maart 2019 20:24:11", "Uw notitie op pagina 12 | locatie 172 | Toegevoegd op zondag 3 maart 2019 20:25:00"],
    ["Russian", "Ваш выделенный отрывок на странице 12 | Место 170–172 | Добавлено: воскресенье, 3 марта 2019 г. в 20:24:11", "Ваша заметка на странице 12 | Место 172 | Добавлено: воскресенье, 3 марта 2019 г. в 20:25:00"],
    ["Japanese", "12ページ|位置No. 170-172のハイライト |作成日: 2019年3月3日日曜日 20:24:11", "12ページ|位置No. 172のメモ |作成日: 2019年3月3日日曜日 20:25:00"],
    ["Chinese", "您在第 12 页（位置 #170-172）的标注 | 添加于 2019年3月3日星期日 下午8:24:11", "您在第 12 页（位置 #172）的笔记 | 添加于 2019年3月3日星期日 下午8:25:00"],
  ];
  for (const [name, mark, note] of languages) it(`reads ${name}, and puts a note on its highlight`, () => {
    const r = readKindle(`\ufeff${clip(DUNE, mark, FEAR)}${clip(DUNE, note, "Say this aloud")}`);
    expect(r.left).toEqual([]);
    expect(r.rows).toEqual([{ title: "Dune", author: "Frank Herbert", text: FEAR, page: "12", from: 170, to: 172, at, note: "Say this aloud" }]);
  });
  it("still gives the words in a language it does not know", () => {
    expect(readKindle(clip(DUNE, "Merkintäsi sivulla 12 | Lisätty 3.3.2019", FEAR)).rows).toEqual([{ title: "Dune", author: "Frank Herbert", text: FEAR }]);
    expect(kindleTime("Added on some day")).toBeUndefined();
  });
  it("keeps the last version of a highlight that was made longer or shorter, and of a note that was written on", () => {
    const h = (loc: string, words: string) => clip(DUNE, `Your Highlight at location ${loc} | Added on Sunday, March 3, 2019 8:24:11 PM`, words);
    const n = (words: string) => clip(DUNE, "Your Note at location 172 | Added on Sunday, March 3, 2019 8:24:11 PM", words);
    const r = readKindle(h("170-171", "Fear is") + h("170-172", FEAR) + h("171-172", "the mind-killer.") + n("Say") + n("Say this") + h("172-173", "Another sentence.") + h("900-901", "Fear is"));
    expect(r.rows.map((x) => [x.text, x.note])).toEqual([["the mind-killer.", "Say this"], ["Another sentence.", undefined], ["Fear is", undefined]]);
    expect(r.again).toBe(3);
  });
  it("names what it leaves out, with the line it is on", () => {
    const text = clip(DUNE, "Your Bookmark on page 3 | Added on Sunday, March 3, 2019 8:24:11 PM", "") + clip(DUNE, "Your Highlight on page 4 | Added on x", "<You have reached the clipping limit for this item>") + clip(DUNE, "Your Highlight on page 5 | Added on x", "") + "just one line\r\n==========\r\n" + `${DUNE}\r\n- Your Highlight on page 9`;
    const r = readKindle(text);
    expect(r.rows).toEqual([]);
    expect(r.left).toEqual([{ line: 1, text: "Dune", reason: "bookmark" }, { line: 6, text: "Dune", reason: "limit" }, { line: 11, text: "Dune", reason: "empty" }, { line: 16, text: "just one line", reason: "broken" }, { line: 18, text: "Dune", reason: "broken" }]);
  });
  it("reads titles with brackets, titles with no author, and a note with no highlight", () => {
    const m = "Your Note on page 3 | Added on x";
    expect(readKindle(clip("Cien años (Spanish Edition) (García Márquez, Gabriel;Pérez, Ana)", m, "a") + clip("Plain report", m, "b")).rows).toEqual([
      { title: "Cien años (Spanish Edition)", author: "Gabriel García Márquez and Ana Pérez", text: "", note: "a", page: "3" }, { title: "Plain report", text: "", note: "b", page: "3" }]);
    expect(authorName("Yuval Noah Harari")).toBe("Yuval Noah Harari");
  });
  it("reads twenty megabytes in a few seconds", () => {
    const one = (i: number) => clip(`Book ${i % 300} (Lee, Ann)`, `Your Highlight on page ${i % 900} | location ${i * 3}-${i * 3 + 2} | Added on Sunday, March 3, 2019 8:24:11 PM`, `Sentence ${i} ${"of the book goes on and on ".repeat(7)}`);
    const text = Array.from({ length: 68_000 }, (_, i) => one(i)).join("");
    expect(text.length).toBeGreaterThan(20_000_000);
    const from = performance.now(), { works } = worksOf(readKindle(text).rows);
    expect(works).toHaveLength(300);
    expect(works.reduce((n, w) => n + w.marks.length, 0)).toBe(68_000);
    expect(performance.now() - from).toBeLessThan(15_000);
  }, 40_000);
});

describe("tables and JSON", () => {
  it("reads Readwise, whatever the order of its columns, and names a row with no book", () => {
    const r = readText('\ufeffHighlight,Book Title,Book Author,Amazon Book ID,Note,Color,Tags,Location Type,Location,Highlighted at,Document tags\r\n"Fear is the ""mind-killer"".",Dune,Frank Herbert,B1,Aloud,yellow,,location,170,2019-03-03 20:24:11+00:00,\r\nA line,Paper,,,,,,page,4,,\r\nlost,,,,,,,,,,\r\n');
    expect(r?.tool).toBe("readwise");
    expect(r?.rows).toEqual([{ title: "Dune", author: "Frank Herbert", text: 'Fear is the "mind-killer".', note: "Aloud", from: 170, to: 170, at: Date.UTC(2019, 2, 3, 20, 24, 11) }, { title: "Paper", text: "A line", page: "4" }]);
    expect(r?.left).toEqual([{ line: 4, text: "lost", reason: "broken" }]);
  });
  it("takes only the marked words from Instapaper, and says where a table breaks off", () => {
    const r = readText('URL,Title,Selection,Folder,Timestamp\nhttps://a.example/x,A page,Some words,Unread,1551644651\nhttps://b.example,B,,Archive,1551644651\njavascript:alert(1),C,Bad,Unread,1\nhttps://d.example,D,"never closed,Unread,1\n');
    expect(r?.rows).toEqual([{ title: "A page", url: "https://a.example/x", text: "Some words", at: 1551644651000 }]);
    expect(r?.left).toEqual([{ line: 4, text: "Bad", reason: "broken" }, { line: 5, text: "The rest of the file", reason: "broken" }]);
  });
  it("reads Hypothesis as CSV and as JSON, names other people, and leaves answers out", () => {
    expect(readText('Created at,Author,Page,URL,Group,Type,Quote,Comment,Tags\n2024-01-02T03:04:05Z,ann,Tides,https://t.example/,Public,Annotation,High water,Why?,\n')?.rows).toEqual([{ title: "Tides", url: "https://t.example/", text: "High water", note: "Why?", at: Date.UTC(2024, 0, 2, 3, 4, 5) }]);
    const a = (user: string, exact: string, more = {}) => ({ uri: "https://t.example/", user: `acct:${user}@hypothes.is`, document: { title: ["Tides"] }, text: "Why?", created: "2024-01-02T03:04:05+00:00", target: [{ selector: [{ type: "TextQuoteSelector", exact }] }], ...more });
    const r = readText(JSON.stringify({ total: 3, rows: [a("ann", "High"), a("bo", "Low"), a("bo", "", { references: ["x"], text: "Yes" })] }));
    expect(r?.rows.map((x) => [x.text, x.note])).toEqual([["High", "ann: Why?"], ["Low", "bo: Why?"]]);
    expect(r?.left).toEqual([{ text: "Yes", reason: "reply" }]);
    expect(readText("{ not json")).toBeNull();
  });
});

describe("books and pages", () => {
  it("one book is one whichever tool names it, in the order of the book, and the same words twice are one", () => {
    expect(workKey({ title: "Dune", author: "Herbert, Frank" })).toBe(workKey({ title: "dune ", author: "Frank Herbert" }));
    expect(workKey({ title: "Dune", author: "Frank Herbert" })).not.toBe(workKey({ title: "Dune", author: "Brian Herbert" }));
    const { works, again } = worksOf([{ title: "Dune", text: "b", from: 9 }, { title: "Dune", text: "a", from: 2 }, { title: "Dune", text: " A ", from: 2 }, { title: "P", url: "https://p.example/?utm_source=x", text: "q" }]);
    expect(works).toEqual([{ title: "Dune", marks: [{ text: "a", from: 2 }, { text: "b", from: 9 }] }, { title: "P", url: "https://p.example/", marks: [{ text: "q" }] }]);
    expect(again).toBe(1);
  });
  it("tells a file of highlights from one of notes, also in UTF-16", async () => {
    const clips = clip(DUNE, "Your Highlight on page 12 | Added on x", "Ünïcode");
    expect(await areHighlights([file("My Clippings.txt", utf16(clips))])).toBe(true);
    expect((await readHighlights([file("My Clippings.txt", utf16(clips))])).works[0]?.marks[0]?.text).toBe("Ünïcode");
    expect(await areHighlights([file("a.txt", "my words\n==========\n")])).toBe(false);
    expect(await areHighlights([file("My Clippings.txt", clips), file("a.md", "# A")])).toBe(false);
    expect(await areHighlights([file("k.json", JSON.stringify({ textContent: "Milk", isTrashed: false }))])).toBe(false);
    await expect(readHighlights([file("a.txt", "nothing of the kind")])).rejects.toThrow(/no highlights in this file/);
  });
});
