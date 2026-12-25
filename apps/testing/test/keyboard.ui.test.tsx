// @vitest-environment happy-dom
// Tests from the keyboard alone: focus goes where the work goes, and comes back.
import { afterEach, expect, it } from "vitest";
import { json } from "./fakeHost";
import { type Drawn, draw, must } from "./uiHarness";

let v: Drawn;
afterEach(() => { v.end(); document.body.replaceChildren(); });
const one = (checks = 0) => draw(() => json({ name: "Ada" }), { before: (m) => { const r = m.fromText("https://a.test/x"); if ("req" in r) m.add({ ...r.req, checks: Array.from({ length: checks }, (_, i) => ({ id: `k${i}`, on: "status" as const, op: "is" as const, value: String(200 + i) })) }); } });

it("sends from anywhere with the command key and Enter, but not from under a dialog", async () => {
  v = await one();
  await v.key(v.field("Request name"), "Enter", { ctrlKey: true });
  expect(v.sent).toHaveLength(1);
  await v.press(v.button("More"));
  await v.press(must(v.all('[role="menuitem"]').find((x) => v.named(x) === "Values…")));
  await v.key(document.body, "Enter", { metaKey: true });
  expect(v.sent).toHaveLength(1);
});

it("starts a new request in the address", async () => {
  v = await one();
  await v.press(v.button("New request"));
  expect(document.activeElement).toBe(v.field("Address, or a curl command"));
});

it("edits a check in place: the value is ready to type over, Enter ends it, and the sentence has the keyboard again", async () => {
  v = await one(2);
  await v.press(v.button(/^Status is 200/));
  const f = v.field("Expected value");
  expect(document.activeElement).toBe(f);
  await v.key(f, "Enter");
  expect(v.sent).toHaveLength(0);
  expect(document.activeElement?.textContent).toBe("Status is 200");
  await v.press(v.button(/^Status is 200/));
  await v.press(v.button("Remove this check"));
  await new Promise((r) => setTimeout(r, 40));
  expect(document.activeElement?.textContent).toBe("Status is 201");
});

it("goes to the missing value, then on to the request it was for", async () => {
  v = await draw(() => json({}), { before: (m) => { const r = m.fromText("https://a.test/{{page}}"); if ("req" in r) m.add(r.req); } });
  await v.send();
  expect(document.activeElement).toBe(v.field("page"));
  await v.type(v.field("page"), "3");
  await v.key(v.field("page"), "Enter");
  expect(v.sent[0]?.url).toBe("https://a.test/3");
});

it("takes the keyboard along when a narrow pane turns from the list to a request and back", async () => {
  v = await draw(undefined, { width: 340, before: (m) => m.addPractice() });
  await v.press(v.button(/^Order some tea/));
  expect(document.activeElement).toBe(v.button("All tests"));
  await v.press(v.button("All tests"));
  expect(document.activeElement?.textContent).toContain("Order some tea");
});

it("takes the keyboard along when the first tests take the page that offered them, and when the last of them goes", async () => {
  v = await draw();
  await v.press(v.button(/^Try it on a tea shop/));
  expect(document.activeElement).toBe(v.button(/^See the teas/));
  await v.press(v.button("More for Tea shop"));
  await v.press(must(v.all('[role="menuitem"]').find((x) => v.named(x) === "Delete collection")));
  await new Promise((r) => setTimeout(r, 40));
  expect(document.activeElement).toBe(v.field("Address, or a curl command"));
});

it("keeps the keyboard in place when Check turns itself off, and when a kept value goes", async () => {
  v = await one();
  await v.send();
  await v.press(v.button(/^200 OK/));
  expect(document.activeElement).toBe(v.button(/ms ?Check$|sCheck$/));
  await v.press(v.value("name"));
  await v.press(must(v.all('[role="menuitem"]').find((x) => v.named(x) === "Keep this value…")));
  await v.press(v.button("Keep value"));
  await v.press(v.button("Stop keeping name"));
  expect(document.activeElement?.closest(".ts-checks")).not.toBeNull();
});
