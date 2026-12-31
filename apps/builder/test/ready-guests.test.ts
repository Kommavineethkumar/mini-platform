// @vitest-environment happy-dom
// The Guest list: heads are counted, not lines, so how many come with one name has to be a number of people.
import { expect, it } from "vitest";
import { desk } from "./readyDesk";

it("takes one person or more for a guest, and counts the ones they bring", { timeout: 30_000 }, () => desk("guests", async (by) => {
  for (const wrong of ["0", "-2", "1.5"]) {
    await by.press("New guest");
    await by.fill({ name: "Jonas Berg", reply: "Coming", howMany: wrong });
    expect(by.text("dialog"), wrong).toContain("Give how many they are as a whole number, 1 or more.");
    await by.press("Cancel");
  }
  await by.press("New guest");
  await by.fill({ name: "Jonas Berg", reply: "Coming", howMany: "2" });
  await by.press("New guest");
  await by.fill({ name: "Fatima Haddad", reply: "Coming", howMany: "" });
  expect(by.text("header")).toContain("3 coming");
}));
