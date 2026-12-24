import { expect, it } from "vitest";
import { chosenColumns, guessColumns, otherMoney } from "./columns";

const wanted = { name: ["name", "payee"], amount: ["amount", "price"] };

it("finds columns by their names, whole names first, each once", () => {
  expect(guessColumns(["Price (EUR)", "Payee", "Name of bank"], wanted)).toEqual({ name: 1, amount: 0 });
  expect(guessColumns(["Amount", "price", "NAME"], wanted)).toEqual({ name: 2, amount: 0 });
  expect(guessColumns(["", "__proto__", "constructor"], wanted)).toEqual({ name: -1, amount: -1 });
});
it("sees when a column's name says that its amounts are in other money", () => {
  const known = (code: string): boolean => ["USD", "INR", "ALL"].includes(code), inr = (name: string): boolean => otherMoney(name, "INR", "₹", known);
  expect(["Price (USD)", "Amount [ USD ]", "Price USD", "Price ($)"].map(inr)).toEqual([true, true, true, true]);
  expect(["Price (INR )", "Price ₹", "Price", "PRICE FOR ALL", "Price (NET)", "USDA price", "Prix (TTC)"].map(inr)).toEqual(Array(7).fill(false));
});
it("holds a choice to the columns there are", () => {
  const guess = { name: 0, amount: 1 };
  expect(chosenColumns(guess, { name: 2, amount: 99, other: 1 }, 3)).toEqual({ name: 2, amount: 1 });
  expect(chosenColumns(guess, { name: -1 }, 3)).toEqual({ name: -1, amount: 1 });
  expect(chosenColumns(guess, "x", 3)).toEqual(guess);
});
