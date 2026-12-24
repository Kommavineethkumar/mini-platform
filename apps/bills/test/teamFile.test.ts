// The team's subscriptions as a file and as a message.
import { parseCsv } from "@mini/bring/csv";
import { expect, it } from "vitest";
import { teamCsv, teamText } from "../src/teamFile";
import { type Entry, rowsOf, type Sub, type Value } from "../src/teamSubs";

const TODAY = "2026-12-24", asha = { id: "u1", name: "Asha" }, ben = { id: "u2", name: "Ben" };
const sub = (over: Partial<Sub>): Sub => ({ kind: "sub", name: "Hosting", amount: 1_800_000, currency: "INR", every: 1, unit: "year", start: "2027-01-10", owner: asha, ...over });
let seq = 0;
const at = (id: string, value: Value, by = "u1"): Entry => ({ id, value, seq: ++seq, by, at: 0 });
const rows = rowsOf([
  at("s:h", sub({ about: "Cancel under Billing, on the hosting page" })), at("u:h~u1", { kind: "use", name: "Asha", uses: true }), at("u:h~u2", { kind: "use", name: "Ben", uses: false }, "u2"),
  at("s:m", sub({ name: "=Mailbox", amount: 1_250, currency: "USD", every: 3, unit: "month", start: "2027-02-01", owner: ben, varies: true })), at("n:m", { kind: "seats", count: 12 }),
  at("s:d", sub({ name: "Design tool", amount: 90_000, unit: "month", start: "2027-01-20", plan: { say: "cancel", for: "2027-01-20", name: "Asha" } })),
  at("s:t", sub({ name: "Chat", amount: 25_000, unit: "month", start: "2027-01-28" })), at("t:t", { kind: "trial", until: "2027-01-28" }),
  at("s:o", sub({ name: "A forum", over: "2026-11-01" })),
], TODAY);

it("writes one row for each, with what a person who does the accounts asks for", () => {
  const { rows: [head, ...all] } = parseCsv(teamCsv(rows)), of = (name: string) => Object.fromEntries((all.find((r) => r[0]?.includes(name)) ?? []).map((v, i) => [head?.[i], v]).filter(([, v]) => v));
  expect(all.map((r) => r[0])).toEqual([expect.stringContaining("=Mailbox"), "Chat", "Design tool", "Hosting", "A forum"]);
  expect(of("Hosting")).toEqual({ Name: "Hosting", Amount: "18000", Currency: "INR", "How often": "every year", "In a year": "18000", "Next payment": "2027-01-10", Status: "Keep or cancel", "Last day to cancel": "2027-01-09", "Looked after by": "Asha", "Used by": "Asha", "Not needed by": "Ben", "What to know": "Cancel under Billing, on the hosting page" });
  expect(of("Mailbox")).toMatchObject({ Amount: "12.5", Currency: "USD", "How often": "every 3 months", "Changes each time": "Yes", "In a year": "50", Status: "Running", Seats: "12" });
  expect(of("Mailbox").Name).not.toMatch(/^=/);
  expect(of("Design")).toMatchObject({ Status: "To be cancelled", "Last day to cancel": "2027-01-19" });
  expect(of("Chat")).toMatchObject({ Status: "Free trial", "Next payment": "2027-01-28" });
  expect(of("forum")).toEqual({ Name: "A forum", Amount: "18000", Currency: "INR", "How often": "every year", Status: "Cancelled", "Looked after by": "Asha", "Cancelled on": "2026-11-01" });
});
it("says the running ones in a message", () => {
  const say = (amount: number, currency: string, about?: boolean) => `${about ? "about " : ""}${currency} ${amount / 100}`;
  expect(teamText("Studio", rows, TODAY, say, (sums) => `${sums.map((s) => say(s.amount, s.currency, s.about)).join(" and ")} a year`)).toBe([
    "What Studio pays for, 24 December 2026", "",
    "4 subscriptions, INR 31800 and about USD 50 a year.", "",
    "=Mailbox: about USD 12.5 every 3 months, renews 1 Feb, Ben looks after it, 12 seats",
    "Chat: INR 250 every month, free until 28 Jan, Asha looks after it",
    "Design tool: INR 900 every month, to be cancelled by 19 Jan, Asha looks after it",
    "Hosting: INR 18000 every year, keep or cancel it by 9 Jan, Asha looks after it, 1 uses it",
  ].join("\n"));
  expect(teamText("Studio", rows.filter((r) => r.where === "over"), TODAY, say, () => "")).toBe("What Studio pays for, 24 December 2026\n\nNo subscriptions are running now.");
});
