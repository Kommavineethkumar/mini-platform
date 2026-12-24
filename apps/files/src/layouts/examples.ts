// Folder layouts (Labs): three plain ones for a person who has none yet. They are used as they are, or kept and then changed. Pure.
import { blanksIn, type Blank, type Part } from "./blanks";
import type { Body, Layout, LayoutFile, LayoutFolder } from "./model";

const b = (blank: string): Part => ({ blank });
const folder = (name: Part[], folders: LayoutFolder[] = [], files: LayoutFile[] = []): LayoutFolder => ({ name, folders, files });
const plain = (...names: string[]): LayoutFolder[] => names.map((name) => folder([name]));

const bodies = new Map<string, Body>();
const file = (id: string, name: Part[], text: Part[]): LayoutFile => {
  const inside = [...new Set(blanksIn(text))];
  bodies.set(id, { text });
  return { name, body: id, size: text.reduce((n: number, part) => n + (typeof part === "string" ? part.length : 8), 0), ...(inside.length ? { inside } : {}) };
};
const year = (id: string): Blank => ({ id, name: "Year", example: "2026", form: "yyyy" });

export const EXAMPLES: readonly Layout[] = [
  {
    id: "example:client", name: "Client project", at: 0, blanks: [{ id: "client", name: "Client", example: "Harbour cafe" }, year("year")],
    root: folder([b("client"), " ", b("year")], [
      folder(["Brief"], [], [file("client-brief", ["Brief template.md"], ["# Brief for ", b("client"), "\n\n## What they need\n\n\n## Who it is for\n\n\n## By when\n\n\n## What it may cost\n\n"])]),
      ...plain("Contract and invoices", "Research", "Work in progress", "Final files", "Messages"),
    ], [
      file("client-readme", ["README.md"], ["# ", b("client"), "\n\nWork for ", b("client"), ", ", b("year"), ".\n\n- Contact:\n- Phone:\n- Agreed on:\n\nFiles that went to the client are in Final files.\n"]),
      file("client-checklist", ["Checklist.md"], ["# Checklist\n\n- [ ] Contract signed\n- [ ] First invoice sent\n- [ ] Brief agreed\n- [ ] First version shown\n- [ ] Final files sent\n- [ ] Last invoice paid\n"]),
    ]),
  },
  {
    id: "example:trip", name: "Trip", at: 0, blanks: [{ id: "place", name: "Place", example: "Lisbon" }, { id: "month", name: "Month", example: "May 2026", form: "MMMM yyyy", lang: "en" }],
    root: folder([b("place"), ", ", b("month")], plain("Tickets", "Where we stay", "Papers and visas", "Receipts", "Photos"), [
      file("trip-days", ["Day by day.md"], ["# ", b("place"), ", ", b("month"), "\n\n## Day 1\n\n\n## Day 2\n\n\n## Day 3\n\n"]),
      file("trip-packing", ["Packing checklist.md"], ["# Packing\n\n- [ ] Passport or ID card\n- [ ] Tickets\n- [ ] Medicine\n- [ ] Chargers and plug adapter\n- [ ] Clothes for the weather\n"]),
      file("trip-costs", ["Costs.csv"], ["Date,What,Paid by,Amount\n"]),
    ]),
  },
  {
    id: "example:household", name: "Year of household papers", at: 0, blanks: [year("year")],
    root: folder(["Household papers ", b("year")], plain("Bank and tax", "Bills and receipts", "Health", "Home", "Insurance", "School and work"), [
      file("home-where", ["What is where.md"], ["# Household papers ", b("year"), "\n\n- Bank and tax: yearly statements, tax letters\n- Bills and receipts: keep receipts for as long as the warranty lasts\n- Health: letters and prescriptions\n- Home: rent or loan, repairs\n- Insurance: policies and claims\n- School and work: contracts, reports\n"]),
    ]),
  },
];
export const isExample = (id: string): boolean => id.startsWith("example:");
export const exampleBody = (id: string): Body | undefined => bodies.get(id);
