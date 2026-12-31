import { describe, expect, it } from "vitest";
import { cleanDraft } from "../src/core/clean";
import { readTyped } from "../src/core/typed";
import type { Draft } from "../src/types";

const TODAY = "2026-12-24";

/** The draft as short lines: details as "value (label)", days as "4/5/1990" (day first), and no empty lists. */
function said(d: Draft): Record<string, unknown> {
  const list = (rows: Draft["emails"]) => rows.map((r) => (r.label ? `${r.value} (${r.label})` : r.value));
  const all: Record<string, unknown> = {
    name: d.name, nickname: d.nickname, role: d.role, company: d.company, emails: list(d.emails), phones: list(d.phones), links: list(d.links), addresses: list(d.addresses), tags: d.tags,
    birthday: d.birthday && [d.birthday.day, d.birthday.month, d.birthday.year].filter(Boolean).join("/"), about: d.about,
  };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length)));
}

const LINES: [string, Record<string, unknown>][] = [
  ["Asha Rao, asha@example.com, 4 May", { name: "Asha Rao", emails: ["asha@example.com"], birthday: "4/5" }],
  ["Mum 98765 43210", { name: "Mum", phones: ["98765 43210"] }],
  ["Asha Rao asha@example.com +91 98765 43210", { name: "Asha Rao", emails: ["asha@example.com"], phones: ["+91 98765 43210"] }],
  ["S. Priya, +91-98765-43210, #neighbour #book-club", { name: "S. Priya", phones: ["+91-98765-43210"], tags: ["neighbour", "book-club"] }],
  ["Ravi K, 098765 43210 (mobile), 022 5550 1234 (work)", { name: "Ravi K", phones: ["098765 43210 (mobile)", "022 5550 1234 (work)"] }],
  ["Asha, 98765-43210(M), 022-5550-1234 (R)", { name: "Asha", phones: ["98765-43210 (mobile)", "022-5550-1234 (home)"] }],
  ["John Smith, (212) 555-0100 ext. 12, 12 Main Street, New York, NY 10001", { name: "John Smith", phones: ["(212) 555-0100 ext. 12"], addresses: ["12 Main Street, New York, NY 10001"] }],
  ["Tom Okafor, +1 212-555-0100, fax +1 212-555-0101", { name: "Tom Okafor", phones: ["+1 212-555-0100", "+1 212-555-0101 (fax)"] }],
  ["Lena Müller, lena@example.de, +49 (0)30 123456-78, b. 4 May", { name: "Lena Müller", emails: ["lena@example.de"], phones: ["+49 (0)30 123456-78"], birthday: "4/5" }],
  ["Lena Müller, Hauptstraße 12, 10115 Berlin", { name: "Lena Müller", addresses: ["Hauptstraße 12, 10115 Berlin"] }],
  ["Jean Dupont, 01 23 45 67 89, ingénieur", { name: "Jean Dupont", phones: ["01 23 45 67 89"], about: "ingénieur" }],
  ["Peter Jones, Flat 4B, 12 Baker Street, London NW1 6XE, 07700 900123", { name: "Peter Jones", addresses: ["Flat 4B, 12 Baker Street, London NW1 6XE"], phones: ["07700 900123"] }],
  ["+91 98765 43210 / +91 98765 43211 Asha Rao", { name: "Asha Rao", phones: ["+91 98765 43210", "+91 98765 43211"] }],
  ["Kim, 6123 4567", { name: "Kim", phones: ["6123 4567"] }],
  // Work.
  ["Tom Okafor, Designer at Northwind", { name: "Tom Okafor", role: "Designer", company: "Northwind" }],
  ["Tom Okafor, Designer, Northwind", { name: "Tom Okafor", role: "Designer", company: "Northwind" }],
  ["Tom Okafor Senior Designer at Northwind", { name: "Tom Okafor", role: "Senior Designer", company: "Northwind" }],
  ["Asha at Northwind", { name: "Asha", company: "Northwind" }],
  ["asha rao, 9876543210, works at northwind", { name: "asha rao", phones: ["9876543210"], company: "northwind" }],
  ["Maria O'Brien (she/her), Head of Sales, Contoso, Inc.", { name: "Maria O'Brien", role: "Head of Sales", company: "Contoso, Inc.", about: "she/her" }],
  ["Asha Rao, Northwind, asha@northwind.example.com", { name: "Asha Rao", company: "Northwind", emails: ["asha@northwind.example.com"] }],
  ["Asha Rao, beekeeper at Northwind since 2019", { name: "Asha Rao", role: "beekeeper", company: "Northwind", about: "since 2019" }],
  // Nicknames.
  ['Asha "Ash" Rao, born 1990-05-04', { name: "Asha Rao", nickname: "Ash", birthday: "4/5/1990" }],
  ["Sunita Rao (Mum), birthday 4 May 1990", { name: "Sunita Rao", nickname: "Mum", birthday: "4/5/1990" }],
  ["Asha Rao aka Ash", { name: "Asha Rao", nickname: "Ash" }],
  // Days.
  ["May Lin, birthday is May 4th, 1990; +1 212 555 0100", { name: "May Lin", birthday: "4/5/1990", phones: ["+1 212 555 0100"] }],
  ["Asha Rao, dob 15/08/1990", { name: "Asha Rao", birthday: "15/8/1990" }],
  ["Asha Rao 4 May", { name: "Asha Rao", birthday: "4/5" }],
  ["Ravi, 29 Feb", { name: "Ravi", birthday: "29/2" }],
  ["Ravi's birthday is on 29 Feb", { name: "Ravi", birthday: "29/2" }],
  ["Asha Rao’s birthday: January 1st 1990", { name: "Asha Rao", birthday: "1/1/1990" }],
  ["James' birthday 31 December, +1 212 555 0100", { name: "James", birthday: "31/12", phones: ["+1 212 555 0100"] }],
  // Links.
  ["Asha Rao, linkedin.com/in/asha-rao, https://asha.example.com/about., @asha_rao", { name: "Asha Rao", links: ["linkedin.com/in/asha-rao", "https://asha.example.com/about", "@asha_rao"] }],
  ["Ravi, Twitter: @ravi_k", { name: "Ravi", links: ["@ravi_k (Twitter)"] }],
  // Other scripts.
  ["王小明, wang@example.com, 13800138000", { name: "王小明", emails: ["wang@example.com"], phones: ["13800138000"] }],
  ["آشا راو, ٠٩٨٧٦٥٤٣٢١٠", { name: "آشا راو", phones: ["٠٩٨٧٦٥٤٣٢١٠"] }],
  ["राम कुमार, +91 98765 43210, 1985-08-15", { name: "राम कुमार", phones: ["+91 98765 43210"], birthday: "15/8/1985" }],
  ["Αλέξης Παππάς, +30 210 555 0100", { name: "Αλέξης Παππάς", phones: ["+30 210 555 0100"] }],
  // Nothing but one thing, or nothing at all.
  ["asha@example.com", { emails: ["asha@example.com"] }],
  ["  ", {}],
  ["Asha Rao,,,, asha@example.com, Asha@Example.com,", { name: "Asha Rao", emails: ["asha@example.com"] }],
];

/** What is not sure goes to the note, as it was typed. */
const UNSURE: [string, string][] = [
  ["Asha Rao, likes tea, allergic to nuts", "likes tea, allergic to nuts"],
  ["Asha Rao. Likes tea. Hates coffee.", "Likes tea. Hates coffee."],
  ["Asha Rao, 4/5", "4/5"], ["Asha Rao, dob 4/5/1990", "dob 4/5/1990"], ["Asha Rao, 4 May 90", "4 May 90"], ["Asha Rao, birthday 4 May 2030", "birthday 4 May 2030"],
  ["Asha Rao, 1990", "1990"], ["Asha Rao, 2019-2023", "2019-2023"], ["Asha Rao, 411001", "411001"], ["Asha Rao, 94105-1234", "94105-1234"], ["Asha Rao, 1234 5678 9012", "1234 5678 9012"], ["Asha Rao, order 1234567890", "order 1234567890"], ["Asha Rao, 20240512", "20240512"],
  ["Asha Rao, met at the gym on 4 May 2024", "met at the gym on 4 May 2024"], ["Asha Rao, anniversary 12 June", "anniversary 12 June"], ["Asha Rao, May 4 at 3pm", "May 4 at 3pm"],
  ["Asha Rao, teacher at the school", "teacher at the school"], ["Asha Rao, wife is a teacher", "wife is a teacher"], ["Asha Rao, worked at Northwind", "worked at Northwind"],
  ["Asha Rao, Pune", "Pune"], ["Asha Rao, Flat 3", "Flat 3"], ["Asha Rao, 12 likes mangoes", "12 likes mangoes"], ["Asha Rao, 1-800-FLOWERS", "1-800-FLOWERS"],
];

const SIGNATURES: [string, string, Record<string, unknown>][] = [
  ["an Indian office", `Best regards,
Asha Rao
Senior Product Designer
Northwind Traders
M: +91 98765 43210 | T: +91 22 5550 1234
E: asha.rao@northwind.example.com
www.northwind.example.com
4th Floor, Tower B, 12 MG Road,
Pune 411001, India

This email and any attachments are confidential and intended solely for the recipient. If you are not the intended recipient contact legal@northwind.example.com.`, {
    name: "Asha Rao", role: "Senior Product Designer", company: "Northwind Traders", phones: ["+91 98765 43210 (mobile)", "+91 22 5550 1234 (phone)"], emails: ["asha.rao@northwind.example.com"],
    links: ["www.northwind.example.com"], addresses: ["4th Floor, Tower B, 12 MG Road, Pune 411001, India"],
  }],
  ["a German one", "--\r\nTom Okafor\r\nHead of Operations | Contoso GmbH\r\nOffice +49 30 5550 1234\r\nMobile +49 151 5550 1234\r\nFriedrichstraße 12, 10117 Berlin\r\ntom@contoso.example.de", {
    name: "Tom Okafor", role: "Head of Operations", company: "Contoso GmbH", phones: ["+49 30 5550 1234 (work)", "+49 151 5550 1234 (mobile)"], addresses: ["Friedrichstraße 12, 10117 Berlin"], emails: ["tom@contoso.example.de"],
  }],
  ["a whole letter", "Hi Priya,\n\nHere is the plan for Monday.\n\nThanks,\nJohn Smith\nVP Engineering, Fabrikam, Inc.\n(212) 555-0100 x204\n1 Main Street, Suite 400, New York, NY 10001\n\nSent from my phone", {
    name: "John Smith", role: "VP Engineering", company: "Fabrikam, Inc.", phones: ["(212) 555-0100 x204"], addresses: ["1 Main Street, Suite 400, New York, NY 10001"], about: "Here is the plan for Monday.",
  }],
  ["a clinic", "S. Priya\nDentist\nBright Smile Clinic\nPh: 044 5550 1234\nWork: 98765 43210\nClosed on Saturday\nPlease consider the environment before printing this email.", {
    name: "S. Priya", role: "Dentist", company: "Bright Smile Clinic", phones: ["044 5550 1234 (phone)", "98765 43210 (work)"], about: "Closed on Saturday",
  }],
  ["a French one", "Kind regards\n\nMarie Dubois\nTél. : 01 23 45 67 89\nmarie@example.fr\n12 rue de la Paix, 75002 Paris", {
    name: "Marie Dubois", phones: ["01 23 45 67 89 (phone)"], emails: ["marie@example.fr"], addresses: ["12 rue de la Paix, 75002 Paris"],
  }],
  ["one with the mail it answers", "Asha Rao\nProject Manager\n\nNorthwind\n12 MG Road\nPune 411001\nTel: 020-5550 1234, Fax: 020-5550 9999\n\nOn Mon, 4 May 2026 at 10:00, Tom <tom@example.com> wrote:\n> call +1 212 555 0100", {
    name: "Asha Rao", role: "Project Manager", company: "Northwind", addresses: ["12 MG Road, Pune 411001"], phones: ["020-5550 1234 (phone)", "020-5550 9999 (fax)"],
  }],
  ["one with labels", "Name: Ravi Kumar\nCompany: Northwind\nTitle: Beekeeper\nMobile: 98765 43210\nAddress: 5 Hill Road, Bandra, Mumbai 400050\nNotes: prefers messages, not calls", {
    name: "Ravi Kumar", company: "Northwind", role: "Beekeeper", phones: ["98765 43210 (mobile)"], addresses: ["5 Hill Road, Bandra, Mumbai 400050"], about: "prefers messages, not calls",
  }],
];

describe("readTyped", () => {
  it.each(LINES)("%s", (line, want) => expect(said(readTyped(line, TODAY).draft)).toEqual(want));
  it.each(UNSURE)("is not sure of: %s", (line, about) => expect(said(readTyped(line, TODAY).draft)).toEqual({ name: "Asha Rao", about }));
  it.each(SIGNATURES)("reads the signature of %s", (_, text, want) => expect(said(readTyped(text, TODAY).draft)).toEqual(want));

  it("marks each piece where it stands, in order and without overlap, and answers a card that can be saved", () => {
    for (const text of [...LINES.map((l) => l[0]), ...UNSURE.map((l) => l[0]), ...SIGNATURES.map((l) => l[1])]) {
      const { draft, parts } = readTyped(text, TODAY);
      let end = 0;
      for (const p of parts) {
        expect(p.from, text).toBeGreaterThanOrEqual(end);
        expect(p.to).toBeGreaterThan(p.from);
        expect(text.slice(p.from, p.to)).toBe(p.text);
        end = p.to;
      }
      if (draft.name) expect(cleanDraft(draft), text).toEqual(draft);
    }
  });
  it("gives each part its kind", () => {
    expect(readTyped('Asha "Ash" Rao, Tel: 98765 43210, #friend', TODAY).parts).toEqual([
      { kind: "name", text: "Asha", from: 0, to: 4 }, { kind: "nickname", text: "Ash", from: 6, to: 9 }, { kind: "name", text: "Rao", from: 11, to: 14 },
      { kind: "phone", text: "98765 43210", from: 21, to: 32 }, { kind: "tag", text: "#friend", from: 34, to: 41 },
    ]);
  });
  it("is not slowed down by what is pasted", () => {
    const start = performance.now();
    for (const s of [" ", "\n", "-", ". ", "a", "1 ", "1-", "( ", "a@", "a@a.", "#a ", "www.", "x:", "4 May ", "May 4, ", "this message ", "12 Main St, ", "at a ", '"', "Designer, ", "\u0301", "+1 212 555 0100 ", ">\n"]) readTyped(s.repeat(10_000), TODAY);
    expect(performance.now() - start).toBeLessThan(6000);
  });
});
