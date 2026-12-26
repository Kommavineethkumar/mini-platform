// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { newCollection, newReq } from "../src/core/request";
import { json } from "./fakeHost";
import { type Drawn, draw } from "./uiHarness";

let d: Drawn | undefined;
afterEach(() => { d?.end(); d = undefined; document.body.replaceChildren(); });
let n = 0;
const answer = (w: { url: string }) => json({ at: ++n, price: w.url.includes("live") ? "12.50" : 12.5, note: "PRIVATE" });
const opened = async (labs = { compare: true }) => {
  d = await draw(answer, { labs, before: (m) => {
    m.changeValues(() => ({ active: "a", sets: [{ id: "a", name: "Test server", values: [{ id: "1", name: "base", value: "https://test.x" }] }, { id: "b", name: "Live server", values: [{ id: "2", name: "base", value: "https://live.x" }] }] }));
    m.addSet(newCollection("Shop", [newReq({ id: "p", name: "Price", url: "{{base}}/price" }), newReq({ id: "o", name: "Order", method: "POST", url: "{{base}}/orders" })])); m.showRun(m.state.set ?? "");
  } });
  return d;
};
const later = () => act(async () => { await new Promise((r) => setTimeout(r, 1300)); });

describe("Compare two servers", () => {
  it("is nowhere while its switch is off", async () => {
    const v = await opened({ compare: false });
    expect(v.text()).not.toMatch(/two servers/i);
    await act(async () => { v.m.compare.show(v.m.state.set ?? ""); });
    expect(v.text()).not.toMatch(/What differs/);
  });
  it("asks before it sends what changes data, says each difference, and ignores one for good", async () => {
    const v = await opened();
    await v.press(v.button("Compare two servers"));
    await v.press(v.button("Compare"));
    expect(v.sent).toEqual([]);
    expect(v.text()).toContain("One request changes data");
    await v.press(v.button("Leave it out")); await later();
    expect(v.sent.map((w) => `${w.method} ${w.url}`)).toEqual(["GET https://test.x/price", "GET https://live.x/price", "GET https://test.x/price"]);
    expect(v.text()).toContain("The one answer differs.");
    expect(v.text()).toContain("price was 12.5, now 12.50 as text");
    expect(v.text()).toContain("Changes on every call, so not compared: at.");
    await v.press(v.button("Ignore price from now on"));
    expect(v.text()).toContain("The one answer is the same.");
    expect(v.writes.at(-1)).toContain('"ignore":["$.price"]');
    expect(v.writes.join()).not.toMatch(/PRIVATE|12\.50/);
    await v.press(v.button("Undo"));
    expect(v.text()).toContain("The one answer differs.");
    await v.press(v.button("Compare again")); await v.press(v.button("Send to both servers")); await later();
    expect(v.sent.filter((w) => w.method === "POST")).toHaveLength(3);
  });
  it("changes the two servers over, and stops", async () => {
    const v = await opened();
    await v.press(v.button("Compare two servers"));
    await v.pick("Was", "b");
    expect(v.m.state.compare).toMatchObject({ a: "b", b: "a" });
    await v.press(v.button("Compare")); await v.press(v.button("Leave it out")); await v.press(v.button("Stop"));
    expect(v.text()).toContain("Stopped. Nothing was compared.");
    expect(v.m.busy()).toBe(false);
  });
});
