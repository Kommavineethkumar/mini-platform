import { expect, it } from "vitest";
import { chosenColumns, guessColumns } from "./columns";

const wanted = { name: ["name", "payee"], amount: ["amount", "price"] };

it("finds columns by their names, whole names first, each once", () => {
  expect(guessColumns(["Price (EUR)", "Payee", "Name of bank"], wanted)).toEqual({ name: 1, amount: 0 });
  expect(guessColumns(["Amount", "price", "NAME"], wanted)).toEqual({ name: 2, amount: 0 });
  expect(guessColumns(["", "__proto__", "constructor"], wanted)).toEqual({ name: -1, amount: -1 });
});
it("holds a choice to the columns there are", () => {
  const guess = { name: 0, amount: 1 };
  expect(chosenColumns(guess, { name: 2, amount: 99, other: 1 }, 3)).toEqual({ name: 2, amount: 1 });
  expect(chosenColumns(guess, { name: -1 }, 3)).toEqual({ name: -1, amount: 1 });
  expect(chosenColumns(guess, "x", 3)).toEqual(guess);
});
