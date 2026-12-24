// @vitest-environment happy-dom
// What a screen reader is told: every control has a name, state is in words and not only in colour, and results are announced.
import { afterEach, expect, it } from "vitest";
import { json } from "./fakeHost";
import { type Drawn, draw } from "./uiHarness";

let v: Drawn;
afterEach(() => { v.end(); document.body.replaceChildren(); });

const nameless = () => [...document.querySelectorAll<HTMLElement>("button,input,select,textarea")].filter((el) => {
  if (el.closest("[aria-hidden='true']") || el.getAttribute("aria-hidden") === "true") return false;
  const label = el.getAttribute("aria-label") || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent) || el.closest("label")?.textContent || (el.tagName === "BUTTON" ? el.textContent : "");
  return !label?.trim();
}).map((el) => el.outerHTML.slice(0, 120));

it("names every control, on each screen", async () => {
  v = await draw();
  expect(nameless()).toEqual([]);
  await v.press(v.button(/^Try it on a tea shop/));
  for (const part of ["Query", "Headers", "Sign-in"]) { await v.press(v.button(part)); expect(nameless(), part).toEqual([]); }
  await v.send();
  expect(nameless()).toEqual([]);
  await v.press(v.button(/^Status is 200/));
  expect(nameless()).toEqual([]);
  await v.press(v.button("Run all in Tea shop"));
  expect(nameless()).toEqual([]);
  await v.press(v.button("More"));
  await v.press(v.all('[role="menuitem"]').find((x) => v.named(x) === "Values…") as HTMLElement);
  expect(nameless()).toEqual([]);
});

it("says how each request went, and a run's result aloud once it is over", async () => {
  v = await draw(undefined, { before: (m) => m.addPractice() });
  await v.press(v.button("Run all in Tea shop"));
  expect(v.all(".ts-step > button").map(v.named)).toEqual(["See the teas: Passed. Open", "Order some tea: Passed. Open", "Look up the order: Failed. Open", "Cancel the order: Passed. Open"]);
  expect(v.all(".ts-req-sub").map((x) => x.textContent)).toEqual(["GETPassed", "POSTPassed", "GET1 failed", "DELETEPassed"]);
  await v.press(v.button("Run again"));
  expect(v.box.querySelector(".ts-past li .sr-only")?.textContent).toMatch(/: 3 of 4 passed, /);
  for (const mark of v.all(".ts-mark, .ts-tape")) expect(mark.getAttribute("aria-hidden")).toBe("true");
});

it("says a failed check in its name, and no answer as an alert", async () => {
  v = await draw(() => json({ a: 1 }, 500), { before: (m) => { const r = m.fromText("https://a.test"); if ("req" in r) m.add({ ...r.req, checks: [{ id: "k", on: "status", op: "is", value: "200" }] }); } });
  await v.send();
  expect(v.button(/^Status is 200/).getAttribute("aria-label")).toBe("Status is 200. Failed, expected 200, got 500. Change");
  v.end();
  v = await draw(() => { throw new Error("Connection refused"); }, { before: (m) => { const r = m.fromText("localhost:3000"); if ("req" in r) m.add(r.req); } });
  await v.send();
  expect(v.box.querySelector('[role="alert"] h2')?.textContent).toBe("Nothing answered at localhost:3000");
});
