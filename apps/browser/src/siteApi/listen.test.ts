// The listener between a tab and what was heard: put into each new page once, one site at a time, and gone when it stops.
import { expect, it, vi } from "vitest";
import { Listener } from "./listen";

const noted = (n: number, over: object = {}) => ({ n, t: n, from: "act", method: "GET", origin: "https://shop.example", path: ["api", "orders"], query: [], headers: [], cookies: "same-origin", places: {}, hid: [], status: 200, type: "application/json", json: "{\"orders\":[1]}", ...over });
/** A tab: which page it shows, and what that page did since it was last asked. */
function tab() {
  const t = { url: "https://shop.example/orders", on: false, calls: [] as object[], asked: [] as string[], gone: false };
  const run = async (script: string) => {
    if (t.gone) throw new Error("no page");
    if (script === "location.href") return t.url;
    const op = /"(on|take|again|forms|off)",/.exec(script.slice(script.lastIndexOf("})(")))?.[1] ?? "";
    t.asked.push(op);
    if (op === "on") { const was = t.on; t.on = true; return was ? "on" : "new"; }
    if (op === "take") return { url: t.url, title: "Your orders", more: false, calls: t.calls.splice(0) };
    if (op === "off") { t.on = false; return "off"; }
    return [];
  };
  return { t, run, go: (url: string) => { t.url = url; t.on = false; } };
}

it("listens again on each page of the site, and starts anew on another site", async () => {
  const { t, run, go } = tab(), ear = new Listener(run, () => () => false);
  t.calls.push(noted(1));
  expect(await ear.listen()).toBe(true);
  await ear.listen();
  expect(t.asked.filter((x) => x === "again")).toHaveLength(1);
  expect(ear.heard()?.calls.map((c) => c.call.title)).toEqual(["Orders"]);
  // The next page counts its calls from 1 again, and what the first one did is still there.
  go("https://shop.example/points"); t.calls.push(noted(1, { path: ["api", "points"], json: "{\"points\":3}" }));
  await ear.listen();
  expect(ear.heard()?.calls.map((c) => [c.call.title, c.call.page]).sort()).toEqual([["Orders", "https://shop.example/orders"], ["Points", "https://shop.example/points"]]);
  // A page is on its way: nothing is lost, and nothing is made up.
  t.gone = true;
  expect(await ear.listen()).toBe(false);
  t.gone = false;
  expect(ear.heard()?.calls).toHaveLength(2);
  go("https://other.example/"); t.calls.push(noted(1, { origin: "https://other.example", path: ["feed"], json: "[1]" }));
  await ear.listen();
  expect([ear.heard()?.origin, ear.heard()?.calls.length]).toEqual(["https://other.example", 1]);
  await ear.stop();
  expect([t.asked.at(-1), ear.heard()]).toEqual(["off", null]);
});

it("leaves out who counts visitors, and asks nothing of a page that is not on the web", async () => {
  const { t, run, go } = tab(), ear = new Listener(run, (page) => (host) => page === "shop.example" && host === "ads.example");
  t.calls.push(noted(1), noted(2, { origin: "https://ads.example", path: ["who"] }));
  await ear.listen();
  expect(ear.heard()?.calls).toHaveLength(1);
  go("about:blank");
  expect(await ear.listen()).toBe(false);
});

it("puts nothing into the page once it was told to stop, also when it was about to", async () => {
  const { t, run } = tab();
  let may: ((yes: boolean) => void) | undefined;
  // Whether Mini may listen here is read from what is kept, and the person closes the panel (or the Agent stops) meanwhile.
  const ear = new Listener(run, () => () => false, () => new Promise<boolean>((done) => { may = done; }));
  const asking = ear.listen();
  await vi.waitFor(() => expect(may).toBeDefined());
  await ear.stop();
  may?.(true);
  expect(await asking).toBe(false);
  expect(t.on).toBe(false);
});
