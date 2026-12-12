// @vitest-environment happy-dom
// A load that failed tries again by itself when the connection returns (the window's `online`, the shell's own connection
// signal) and when the window is focused, without showing a loading state; one that fails again changes nothing on screen.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { useLoad, RETRY_GAP_MS } from "../common/hooks";
import { connection } from "../../state/connection";

let root: HTMLElement;
let calls = 0;
let fail = true;
let renders: string[] = [];
const load = async () => { calls++; if (fail) throw new Error("offline"); return "catalogue"; };
function Page() {
  const l = useLoad(load, []);
  const line = l.error ? `error:${l.error}${l.loading ? ":loading" : ""}` : l.loading ? "loading" : `data:${l.data}`;
  renders.push(line);
  return h("p", { id: "s" }, line);
}
const text = () => root.querySelector("#s")?.textContent;
const setOnline = (v: boolean) => Object.defineProperty(navigator, "onLine", { value: v, configurable: true });
const tick = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  calls = 0; fail = true; renders = []; setOnline(true); connection.value = "online";
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.useRealTimers(); setOnline(true); });

const mount = async () => { act(() => render(h(Page, {}), root)); await tick(); };

describe("useLoad after an error", () => {
  it("retries when the network comes back, and the data replaces the error", async () => {
    await mount();
    expect(text()).toMatch(/^error:/);
    setOnline(false); window.dispatchEvent(new Event("offline"));
    await tick(RETRY_GAP_MS * 2);
    expect(calls).toBe(1); // offline: nothing is asked
    fail = false; setOnline(true);
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await tick();
    expect(calls).toBe(2);
    expect(text()).toBe("data:catalogue");
  });

  it("shows no loading state while it retries, and no change when the retry fails again", async () => {
    await mount();
    const before = renders.length;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await tick();
    expect(calls).toBe(2);
    expect(renders.slice(before).every((r) => !r.includes("loading"))).toBe(true);
    expect(text()).toMatch(/^error:/);
  });

  it("retries when the window regains focus, but not more than once in the gap", async () => {
    await mount();
    await tick(RETRY_GAP_MS + 1);
    fail = false;
    await act(async () => { window.dispatchEvent(new Event("focus")); window.dispatchEvent(new Event("focus")); });
    await tick();
    expect(calls).toBe(2);
    expect(text()).toBe("data:catalogue");
  });

  it("retries when the shell's connection goes from reconnecting back to online", async () => {
    await mount();
    await tick(RETRY_GAP_MS + 1);
    connection.value = "reconnecting";
    await tick();
    expect(calls).toBe(1);
    fail = false; connection.value = "online";
    await tick();
    expect(calls).toBe(2);
    expect(text()).toBe("data:catalogue");
  });

  it("takes a second try a little after `online`, when the first met a network that was not ready", async () => {
    await mount();
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await tick();
    expect(calls).toBe(2);
    fail = false;
    await tick(RETRY_GAP_MS + 150);
    expect(calls).toBe(3);
    expect(text()).toBe("data:catalogue");
  });

  it("does nothing when the load has not failed, and stops listening once it has recovered", async () => {
    fail = false;
    await mount();
    expect(text()).toBe("data:catalogue");
    await act(async () => { window.dispatchEvent(new Event("online")); window.dispatchEvent(new Event("focus")); });
    await tick(RETRY_GAP_MS * 2);
    expect(calls).toBe(1);
  });
});
