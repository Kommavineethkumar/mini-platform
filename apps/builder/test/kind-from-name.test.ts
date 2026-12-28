import { expect, it } from "vitest";
import { named, newRow } from "../src/core/fieldRows";
import { kindFromName } from "../src/core/kindFromName";

it.each([
  ["date", ["Next watering date", "Date", "Date of birth", "Birthday", "Due", "Due by", "Last watered", "Next service due", "Bought on", "Deadline"]],
  ["number", ["Price", "Unit price", "Price per box", "Cost (INR)", "Quantity in stock", "Age", "How many seats", "Number of guests", "Monthly rent"]],
  ["email", ["Email", "Work e-mail", "Email address"]],
  ["url", ["Website", "Shop link"]],
  ["long", ["Notes", "Description"]],
  ["file", ["Photo", "Photo of the plant"]],
  ["files", ["Photos", "Site pictures", "Attachments"]],
  ["yesno", ["Paid?", "Needs shade?", "Is indoor", "Paid", "Returned", "Signed"]],
  ["text", ["", "Name", "Last name", "Phone number", "Order number", "Date palm", "Updates", "Where from?", "What is it?", "Page", "Weight", "Amount", "Next step", "Message", "Linked to", "Has"]],
] as const)("reads %s from the name", (kind, names) => {
  for (const n of names) expect(kindFromName(n), n).toBe(kind);
});

it("goes with the name of a new line only, and only from the kind its last name said", () => {
  const row = newRow("Pri");
  expect(named(row, "Price").type).toBe("number");
  expect(named(named(row, "Price"), "Prices").type).toBe("text");
  expect(named({ ...row, type: "choice" }, "Price").type).toBe("choice");
  expect(named({ id: "cost", label: "Pri", type: "text" }, "Price")).toEqual({ id: "cost", label: "Price", type: "text" });
});
