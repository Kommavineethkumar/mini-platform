// Several people in one pasted text: what is a list, what is read of each, and above all what stays one person.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { LIST_TEXT, readList } from "../src/core/list";
import type { Draft } from "../src/types";
import { listLook, listSaid } from "../src/ui/words";

const TODAY = "2026-12-24";
const list = (text: string) => readList(text, TODAY);
/** Each person as "name | emails | phones". */
const brief = (d: Draft) => [d.name, d.emails.map((e) => e.value).join(" "), d.phones.map((p) => p.value).join(" / ")].join(" | ").replace(/[ |]+$/, "");
const who = (text: string) => list(text)?.read.drafts.map(brief) ?? null;
const ASHA = "asha@example.com", TOMAS = "tomas@example.com", BEN = "ben@example.com";
const TWO = [`Asha Rao | ${ASHA}`, `Tomas Lind | ${TOMAS}`];

describe("the To line of a mail", () => {
  it.each([
    ["commas and semicolons", `Asha Rao <${ASHA}>, Tomas Lind <${TOMAS}>; ${BEN}`, [...TWO, `${BEN} | ${BEN}`]],
    ["one address on each line", `Asha Rao <${ASHA}>\nTomas Lind <${TOMAS}>\n`, TWO],
    ["quoted names", `"Asha Rao" <${ASHA}>, 'Tomas Lind' <${TOMAS}>,`, TWO],
    ["a comma inside a quoted name, and a quote inside it", `"Rao, Asha" <${ASHA}>, "Lind, Tomas \\"Tom\\"" <${TOMAS}>`, [`Rao, Asha | ${ASHA}`, `Lind, Tomas "Tom" | ${TOMAS}`]],
    ["a comma inside a plain name, between semicolons", `Rao, Asha <${ASHA}>; van der Berg, Anna Maria <anna@example.com>`, [`Rao, Asha | ${ASHA}`, "van der Berg, Anna Maria | anna@example.com"]],
    ["the same between commas", `Rao, Asha <${ASHA}>, Lind, Tomas <${TOMAS}>`, [`Rao, Asha | ${ASHA}`, `Lind, Tomas | ${TOMAS}`]],
    ["a title after the comma", `Asha Rao, PhD <${ASHA}>, Tomas Lind, Jr. <${TOMAS}>`, [`Asha Rao, PhD | ${ASHA}`, `Tomas Lind, Jr. | ${TOMAS}`]],
    ["someone without an address between commas", `Ben Okafor, Asha Rao <${ASHA}>, Tomas Lind <${TOMAS}>`, ["Ben Okafor", ...TWO]],
    ["lines wrapped by the mail app, and its own words", `To: Asha Rao <${ASHA}>, Tomas\n Lind <${TOMAS}>,\n\t${BEN}\nCc: mei@example.com\nSubject: Rehearsal`, [...TWO, `${BEN} | ${BEN}`, "mei@example.com | mei@example.com"]],
    ["names in brackets after the address", `${ASHA} (Asha Rao), ${TOMAS} (Tomas Lind)`, TWO],
    ["the address in place of a name", `${ASHA} <${ASHA}>; Tomas Lind <${TOMAS}>; ${BEN} <${BEN}>`, [`${ASHA} | ${ASHA}`, `Tomas Lind | ${TOMAS}`, `${BEN} | ${BEN}`]],
    ["addresses alone, once there are three of different people", `${ASHA}\n${TOMAS}\n${BEN}`, [ASHA, TOMAS, BEN].map((e) => `${e} | ${e}`)],
    ["mailto and odd spaces", `Asha Rao <mailto:${ASHA}>,\u00a0Tomas Lind\u00a0<${TOMAS}>`, TWO],
  ])("%s", (_what, text, people) => { expect(who(text)).toEqual(people); });

  it.each([
    ["two addresses without a name", `${ASHA}, asha.rao@work.example`],
    ["addresses that start the same", "asha@a.example, asha@b.example, asha@c.example"],
    ["one name, then another address", `Asha Rao <${ASHA}>, asha@home.example`],
    ["one name with two addresses", `Asha Rao <${ASHA}>, Asha Rao <asha@home.example>`],
    ["words around them", `Please write to Asha Rao <${ASHA}> or Tomas Lind <${TOMAS}> about the hall.`],
    ["a line between them that could be about either", `Asha Rao <${ASHA}>\nEditor\nTomas Lind <${TOMAS}>`],
  ])("stays one: %s", (_what, text) => { expect(list(text)).toBeNull(); });
});

describe("one person on each line", () => {
  const PHONES = ["Asha Rao |  | 98765 55501", "Tomas Lind |  | 98765 55502"];
  it.each([
    ["with different details", `Asha Rao, ${ASHA}, +91 98765 55501\nTomas Lind, ${TOMAS}\nBen Okafor, +44 20 7946 0011`, [`Asha Rao | ${ASHA} | +91 98765 55501`, `Tomas Lind | ${TOMAS}`, "Ben Okafor |  | +44 20 7946 0011"]],
    ["bullets and dashes", "- Asha Rao - 98765 55501\n- Tomas Lind - 98765 55502", PHONES],
    ["numbers and colons", "1. Asha Rao: 98765 55501\n2) Tomas Lind: 98765 55502", PHONES],
    ["empty lines between them", "Asha Rao 98765 55501\n\nTomas Lind 98765 55502", PHONES],
    ["no space after the commas", `Asha Rao,${ASHA},9876555501\nTomas Lind,${TOMAS},9876555502`, [`Asha Rao | ${ASHA} | 9876555501`, `Tomas Lind | ${TOMAS} | 9876555502`]],
    ["tabs, with an empty cell", `Asha Rao\t${ASHA}\t9876555501\nTomas Lind\t\t9876555502\nBen Okafor\t${BEN}\t`, [`Asha Rao | ${ASHA} | 9876555501`, "Tomas Lind |  | 9876555502", `Ben Okafor | ${BEN}`]],
    ["a column that counts", "1\tAsha Rao\t98765 55501\n2\tTomas Lind\t98765 55502", PHONES],
    ["quoted cells", `"Rao, Asha",${ASHA}\n"Lind, Tomas",${TOMAS}`, [`Rao, Asha | ${ASHA}`, `Lind, Tomas | ${TOMAS}`]],
    ["semicolons on one line", `Asha Rao ${ASHA}; Tomas Lind ${TOMAS}`, TWO],
    ["what people are called in a phone", "Mum 98765 55501\nRavi Plumber 98765 55502", ["Mum |  | 98765 55501", "Ravi Plumber |  | 98765 55502"]],
    ["other scripts", "山田 太郎, 090-1234-5678\n王小明, +86 138 0013 8000", ["山田 太郎 |  | 090-1234-5678", "王小明 |  | +86 138 0013 8000"]],
  ])("%s", (_what, text, people) => { expect(who(text)).toEqual(people); });

  it("joins the two halves of a name only when the emails say that they are", () => {
    expect(who("Asha\tRao\tasha.rao@example.com\nTomas\tLind\ttlind@example.com")).toEqual(["Asha Rao | asha.rao@example.com", "Tomas Lind | tlind@example.com"]);
    expect(who("Rao, Asha, asha.rao@example.com\nLind, Tomas, tlind@example.com")).toEqual(["Rao, Asha | asha.rao@example.com", "Lind, Tomas | tlind@example.com"]);
    expect(list(`Asha\tChennai\t${ASHA}\nTomas\tLund\t${TOMAS}`)?.read.drafts.map((d) => [d.name, d.about])).toEqual([["Asha", "Chennai"], ["Tomas", "Lund"]]);
  });

  it("reads the rest of a line as when it is typed", () => {
    expect(list(`Asha Rao, 4 May, ${ASHA}, likes tea\nTomas Lind, Editor, ${TOMAS}`)?.read.drafts).toMatchObject([{ birthday: { month: 5, day: 4 }, about: "likes tea" }, { role: "Editor" }]);
  });

  it("takes names alone from three on, when each looks like a whole name", () => {
    expect(who("Asha Rao\nTomas Lind\nBen Okafor")).toEqual(["Asha Rao", "Tomas Lind", "Ben Okafor"]);
    for (const text of ["Asha Rao\nTomas Lind", "Milk\nEggs\nBread", "Asha Rao\nSenior Editor\nNorthlight Press", "Asha Rao\nLake Road\nChennai", "buy the tickets\ncall the hall\npay the choir", "Asha Rao\nTomas Lind\nBen Okafor\nwe meet on Monday at nine"]) expect(list(text)).toBeNull();
  });

  it("tells which lines name no one, and keeps a number or an address that has no name", () => {
    const mail = list("Hi Ben,\nHere are the numbers:\nAsha Rao 98765 55501\nTomas Lind 98765 55502\nMei Chen 98765 55503\nThanks,\nMaya");
    expect([mail?.count, mail?.read.unread]).toEqual([3, ["Hi Ben,", "Here are the numbers:", "Thanks,", "Maya"]]);
    expect(list(`Choir 2026\n- Asha Rao, ${ASHA}\n- Tomas Lind, ${TOMAS}`)?.read.unread).toEqual(["Choir 2026"]);
    const odd = `Asha Rao, ${ASHA}\nTomas Lind, ${TOMAS}\nBen Okafor, ${BEN}\n`;
    expect(who(`${odd}+46 8 555 0100`)?.[3]).toBe("+46 8 555 0100 |  | +46 8 555 0100");
    expect(list(`${odd}to be confirmed`)?.read.unread).toEqual(["to be confirmed"]);
  });

  it("counts someone who is there twice once", () => {
    const found = list(`Asha Rao, ${ASHA}\nTomas Lind, ${TOMAS}\nAsha Rao, ${ASHA}, +91 98765 55501`);
    expect([found?.count, found?.read.drafts.length]).toEqual([2, 3]);
  });
});

describe("signatures one under the other", () => {
  it("are one card each, also with a gap inside or a greeting before the name", () => {
    const text = `Asha Rao\nEditor, Northlight Press\n\n${ASHA}\n+91 98765 55501\n\nBest regards,\nTomas Lind\nDesigner\n${TOMAS}`;
    expect(who(text)).toEqual([`Asha Rao | ${ASHA} | +91 98765 55501`, `Tomas Lind | ${TOMAS}`]);
    expect(list(text)?.read.drafts).toMatchObject([{ role: "Editor", company: "Northlight Press" }, { role: "Designer" }]);
  });
});

describe("one person stays one", () => {
  it.each([
    ["a signature with two numbers and two emails", `Asha Rao\nEditor, Northlight Press\nMobile: +91 98765 55501\nOffice: +44 20 7946 0011\n${ASHA}\nasha@home.example`],
    ["the same with gaps", `Asha Rao\n\n+91 98765 55501\n+44 20 7946 0011\n\n${ASHA}\n\nasha@home.example`],
    ["offices", "Asha Rao\nLondon +44 20 7946 0000\nNew York +1 212 555 0100"],
    ["offices under a full line", `Asha Rao, ${ASHA}\nLondon +44 20 7946 0000\nChennai +91 44 5555 0100`],
    ["home and work", "Asha home 98765 55501\nAsha work 98765 55502"],
    ["where they work, in a part of its own", "Asha Rao\nasha@northlight.example\n\nNorthlight Press\n+44 20 7946 0000\n12 Quay Street"],
    ["the company with the domain of its address", "Asha Rao, asha@bluedoor.example\nBlue Door, hello@bluedoor.example"],
    ["an assistant", `Asha Rao\n${ASHA}\n\nAssistant: Ben Okafor\n${BEN}`],
    ["desks of a company", "Sales: sales@northwind.example\nSupport: support@northwind.example\nAsha Rao: asha@northwind.example"],
    ["a letter with a signature", `Hi Asha,\n\nCan we meet on Monday? Bring the plans.\n\nBest regards,\n\nTomas Lind\nDesigner\n${TOMAS}\n+46 8 555 0100`],
    ["a sentence with two numbers", "Dear team,\nplease call Asha Rao on 98765 55501 or Tomas on 98765 55502, thanks"],
    ["two lines that say different things", `Asha Rao, ${ASHA}\nQuay House, +44 20 7946 0000`],
    ["a card with headings of its own", `Name: Asha Rao\nEmail: ${ASHA}\nPhone: 98765 55501`],
    ["nothing", " \n "],
  ])("%s", (_what, text) => { expect(list(text)).toBeNull(); });

  it("whatever one person the tests of the typed box know", () => {
    const file = join(dirname(fileURLToPath(import.meta.url)), "typed.test.ts"), offered: string[] = [];
    let seen = 0;
    const look = (node: ts.Node): void => { if (ts.isStringLiteralLike(node)) { seen++; if (list(node.text)) offered.push(node.text); } ts.forEachChild(node, look); };
    look(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
    expect(seen).toBeGreaterThan(200);
    expect(offered).toEqual([]);
  });
});

describe("a whole file as text", () => {
  const card = (name: string) => `BEGIN:VCARD\nVERSION:3.0\nFN:${name}\nEND:VCARD\n`;
  it("contact cards, even a single one", () => {
    expect([list(card("Asha Rao") + card("Tomas Lind"))?.count, list(card("Asha Rao"))?.file]).toEqual([2, true]);
    expect(list("BEGIN:VCARD\nnothing")).toBeNull();
  });
  it("a table with headings, by commas or as a spreadsheet copies it", () => {
    for (const sep of [",", "\t", ";"]) expect(who(["Name", "Email", "Phone"].join(sep).concat(`\nAsha Rao${sep}${ASHA}${sep}98765 55501\nTomas Lind${sep}${TOMAS}${sep}`))).toEqual([`Asha Rao | ${ASHA} | 98765 55501`, `Tomas Lind | ${TOMAS}`]);
    expect(who("First name\tLast name\tMobile\nAsha\tRao\t98765 55501")).toEqual(["Asha Rao |  | 98765 55501"]);
  });
});

describe("a long text", () => {
  const letters = (i: number) => String(i).replace(/\d/g, (d) => "abcdefghij"[Number(d)] ?? "");
  const line = (i: number) => `Asha R${letters(i)}, a${i}@example.com, likes tea and long walks by the sea\n`;
  const long = (n: number) => Array.from({ length: n }, (_, i) => line(i)).join("");
  it("is read quickly, and without the half line at the limit", () => {
    const text = long(4000).slice(0, LIST_TEXT);
    expect(text.length).toBe(LIST_TEXT);
    const from = performance.now();
    expect(list(text)?.count).toBe(text.split("\n").length - 1);
    expect(performance.now() - from).toBeLessThan(5000);
  });
  it("of more people than People keeps says so", () => {
    const found = list(Array.from({ length: 5001 }, (_, i) => `a${i}@example.com`).join("\n"));
    expect([found?.read.problem, found?.read.drafts]).toEqual(["This list has more than 5,000 people. Paste one part of it at a time.", []]);
  });
  it.each([["x"], ["\n "], ["\" "], ["< a@"], ["\"a\",\n"], ["Aa, "], ["1 "], ["a\t"], ["Asha Rao <"], ["- "], ["("]])("of nothing but %j is not slow", (bit) => {
    const from = performance.now();
    list(bit.repeat(Math.ceil(LIST_TEXT / bit.length)));
    expect(performance.now() - from).toBeLessThan(5000);
  });
});

it("is offered in plain words", () => {
  const six = list(Array.from({ length: 6 }, (_, i) => `Asha R${"abcdef"[i]}, a${i}@example.com`).join("\n"));
  expect(six && [listSaid(six), listLook(six)]).toEqual(["This looks like 6 people.", "Look at all 6"]);
  const two = list(`Asha Rao ${ASHA}\nTomas Lind ${TOMAS}`), one = list("BEGIN:VCARD\nFN:Asha Rao\nEND:VCARD");
  expect(two && listLook(two)).toBe("Look at both");
  expect(one && [listSaid(one), listLook(one)]).toEqual(["This is a contacts file with 1 person.", "Look at it"]);
});
