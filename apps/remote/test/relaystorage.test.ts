// Over the relay the page runs in an origin of its own, without browser storage. The portal puts a stand-in at the top of
// the page (crates/mini-portal/src/relay_storage.js); here it is run as the browser would, and the phone client on top of it.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { createLinkSource, loadSavedClient, type LinkEnv } from "../src/client";
import { snapshot } from "./fixtures";

const script = readFileSync(new URL("../../../crates/mini-portal/src/relay_storage.js", import.meta.url), "utf8");

/** One tab's history entry, which outlives a reload of the page in it. */
const entry = () => {
  let state: unknown = null;
  return { get state() { return state; }, replaceState(s: unknown) { state = structuredClone(s); } };
};

/** Load the page in `history`'s entry: a new window, with storage that throws unless `own` is given. */
function load(history: ReturnType<typeof entry>, own?: unknown) {
  const window = Object.create(null) as { localStorage: Storage; sessionStorage: Storage; addEventListener: (type: string, cb: () => void) => void };
  const heard: Record<string, () => void> = {};
  window.addEventListener = (type, cb) => { heard[type] = cb; };
  for (const name of ["localStorage", "sessionStorage"]) {
    Object.defineProperty(window, name, { configurable: true, get() { if (own) return own; throw new Error("SecurityError"); } });
  }
  new Function("window", "history", script)(window, history);
  return { window, heard };
}

function phone(history: ReturnType<typeof entry>, hash = "") {
  const { window, heard } = load(history);
  const env: LinkEnv = {
    fetch: async (url) => new Response(JSON.stringify(url.endsWith("/pair") ? { clientToken: "tok", deviceId: "phone", snapshot: snapshot() } : { snapshot: snapshot() })),
    location: { pathname: "/remote/rs_1", search: "", hash },
    history,
    storage: [window.localStorage, window.sessionStorage],
  };
  return { env, heard, source: createLinkSource({ sessionId: "rs_1", apiBase: "/relay/rs_1", via: "relay" }, env) };
}

it("a phone paired on the relay's page is still paired after a reload, and signed out after it forgets", async () => {
  const tab = entry();
  await phone(tab).source.pair("K7QX");
  const again = phone(tab);
  expect(loadSavedClient(again.env, "rs_1")).toEqual({ clientToken: "tok", deviceId: "phone" });
  expect(again.source.deviceId()).toBe("phone");
  again.source.forget();
  expect(loadSavedClient(phone(tab).env, "rs_1")).toBeNull();
});

it("what one tab keeps is not in another", async () => {
  await phone(entry()).source.pair("K7QX");
  expect(loadSavedClient(phone(entry()).env, "rs_1")).toBeNull();
});

it("the page's own history state is kept, and may replace the entry's without losing what was stored", () => {
  const tab = entry();
  tab.replaceState({ miniPocket: true });
  const { window, heard } = load(tab);
  window.localStorage.setItem("mini.remote.stripMode", "1");
  expect(tab.state).toMatchObject({ miniPocket: true });
  tab.replaceState(null);
  heard.pagehide();
  const { localStorage } = load(tab).window;
  expect([localStorage.length, localStorage.key(0), localStorage.getItem("mini.remote.stripMode"), localStorage.getItem("none")]).toEqual([1, "mini.remote.stripMode", "1", null]);
  localStorage.clear();
  expect(load(tab).window.localStorage.length).toBe(0);
});

it("a page that has browser storage keeps using it", () => {
  const own = { length: 0 };
  const tab = entry();
  expect(load(tab, own).window.localStorage).toBe(own);
  expect(tab.state).toBeNull();
});
