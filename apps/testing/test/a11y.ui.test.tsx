// @vitest-environment happy-dom
// What a screen reader is told: every control has a name, state is in words and not only in colour, and results are announced.
import { afterEach, expect, it } from "vitest";
import type { PageAnswer } from "../src/core/pages";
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

const said = () => v.all('[role="status"]').map((x) => x.textContent ?? "").filter(Boolean);

it("says the answer when it comes, with how many checks failed, and not one that was there before", async () => {
  v = await draw((w) => json({ a: 1 }, w.url.endsWith("/no") ? 500 : 200), { before: (m) => {
    for (const [at, id] of [["https://a.test/ok", "one"], ["https://a.test/no", "two"]] as const) { const r = m.fromText(at); if ("req" in r) m.add({ ...r.req, name: id, checks: [{ id, on: "status", op: "is", value: "200" }] }); }
  } });
  await v.send();
  expect(said()).toEqual(["Answer: 500 Server error. 1 of 1 check failed."]);
  await v.press(v.button(/^one/));
  expect(said()).toEqual([]);
  await v.send();
  expect(said()).toEqual(["Answer: 200 OK. Every check holds."]);
  await v.press(v.button(/^two/));
  expect(said()).toEqual([]);
});

it("says where a request or a collection went when it is moved", async () => {
  v = await draw(undefined, { before: (m) => m.addPractice() });
  await v.key(v.button(/^See the teas/), "ArrowDown", { altKey: true });
  expect(said()).toEqual(["See the teas is now 2 of 4."]);
  await v.press(v.button("More for See the teas"));
  await v.press(v.all('[role="menuitem"]').find((x) => v.named(x).startsWith("Move up")) as HTMLElement);
  expect(said()).toEqual(["See the teas is now 1 of 4."]);
});

it("says how a page check went once it is over", async () => {
  v = await draw(undefined, { before: (m) => m.addPage({ id: "c1", name: "Sign up", host: "shop.example", steps: 2, blanks: [] }) });
  const answer = (ok: boolean): PageAnswer => ({ ok, ms: 900, said: ok ? "Passed" : "Failed at step 2: no button", steps: [{ say: "Open shop.example", state: "passed", ms: 4 }, { say: "Click Join", state: ok ? "passed" : "failed", ms: 5 }], kept: {}, picture: false });
  v.host.runPage = async () => answer(false);
  await v.send();
  expect(said()).toEqual(["Failed at step 2"]);
  v.host.runPage = async () => answer(true);
  await v.send();
  expect(said()).toEqual(["Passed"]);
});
