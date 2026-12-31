// @vitest-environment happy-dom
// A paired phone in use while something happens to it on the computer: its access ends, a request is answered there, a new link is opened.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createLinkSource, type LinkSource } from "../src/client";
import type { RemotePendingRequest, RemoteSnapshot } from "../src/protocol";
import { RemoteApp } from "../src/ui/App";
import { ENDS_SOON_MS } from "../src/ui/Mobile";
import { linkStore } from "../src/ui/state";
import { AGENT, NOTES, snapshot } from "./fixtures";

const root = document.createElement("div");
document.body.append(root);
let live: LinkSource;
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
/** The parts of the page are loaded as they are first drawn. */
const until = (ok: () => boolean) => vi.waitFor(async () => { await settle(); expect(ok()).toBe(true); }, { timeout: 4000 });
beforeEach(() => { localStorage.clear(); Object.assign(window, { innerWidth: 390, innerHeight: 800 }); });
afterEach(() => { act(() => render(null, root)); });

const REQUEST: RemotePendingRequest = { id: "rq1", kind: "action", summary: "Send the report", risk: "low", actor: { kind: "agent" }, createdAt: 1, expiresAt: Date.now() + 600_000 };

/** The computer, as the direct link answers, and one phone that is paired with it. */
async function phone(snap: RemoteSnapshot) {
  const good = new Set(["t1"]), answered: string[] = [], held = new Map([["mini.remote.client.rs_1", JSON.stringify({ clientToken: "t1", deviceId: "d1" })]]);
  const c = { ends: 0 }, status = new Map<string, "allowed" | "denied" | "expired">(), location = { pathname: "/remote/rs_1", search: "", hash: "" };
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.endsWith("/pair")) { const t = `t${good.size + 2}`; good.add(t); return json({ clientToken: t, deviceId: t, snapshot: snap, ...(c.ends ? { expiresAt: c.ends } : {}) }); }
    if (!good.has(String((init?.headers as Record<string, string> | undefined)?.Authorization).slice(7))) return json({ error: { code: "unauthenticated", message: "This paired device was disconnected or expired." } }, 401);
    if (body.op === "decide_request") {
      const was = status.get(body.requestId);
      if (was) return json({ error: { code: "conflict", message: `this request is already ${was}.` } }, 409);
      status.set(body.requestId, body.decision === "deny" ? "denied" : "allowed");
      answered.push(body.decision);
    }
    return url.endsWith("/state") ? json({ snapshot: { ...snap, requests: snap.requests.filter((r) => !status.has(r.id)) } }) : json({ ok: true, status: "ok" });
  });
  live = createLinkSource({ sessionId: "rs_1", apiBase: "/s/rs_1", via: "direct" }, { fetch, location, history: { replaceState: () => { location.hash = ""; } }, storage: [{ getItem: (k) => held.get(k) ?? null, setItem: (k, v) => void held.set(k, v), removeItem: (k) => void held.delete(k) }] });
  await act(async () => { render(<RemoteApp source={live} store={linkStore("rs_1")} />, root); });
  await until(() => !!root.querySelector(".mobile"));
  return Object.assign(c, { held, good, answered, status, location, fetch });
}
const box = () => root.querySelector<HTMLTextAreaElement>(".live-output textarea, textarea")!;
const type = (v: string) => act(async () => { const el = box(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const button = (label: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.textContent ?? "").trim() === label)!;
const press = async (label: string) => { await act(async () => { button(label).click(); }); await settle(); };
const said = () => root.querySelector(".notice-pill, .notice")?.textContent ?? root.textContent ?? "";

describe("a phone whose access ends in the middle of a sentence", () => {
  it("has the words back once it is connected again", async () => {
    const c = await phone(snapshot({ apps: [NOTES, AGENT] }));
    await type("Tell Ada that the boat leaves at nine");
    c.good.clear();
    await act(async () => { await live.refresh(); });
    await until(() => !!root.textContent?.includes("Connect to your Mini"));
    await act(async () => { await live.pair("ABCD-EFGH"); });
    await until(() => !!root.querySelector("textarea"));
    expect(box().value).toBe("Tell Ada that the boat leaves at nine");
  });

  it("but keeps nothing when the person disconnected this phone", async () => {
    await phone(snapshot({ apps: [NOTES, AGENT] }));
    await type("Private words");
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes("Apps"))!.click(); });
    await press("Disconnect this phone");
    await act(async () => { await live.pair("ABCD-EFGH"); });
    await until(() => !!root.querySelector("textarea"));
    expect(box().value).toBe("");
  });

  it("is told some minutes before, and says in Apps until when it stays connected", async () => {
    const c = await phone(snapshot());
    c.good.clear();
    c.ends = Date.now() + ENDS_SOON_MS + 150;
    await act(async () => { await live.pair("ABCD-EFGH"); });
    await until(() => said().includes("This phone stays connected until"));
    expect(said()).toContain("After that it needs a new code from your computer. What you typed stays here.");
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes("Apps"))!.click(); });
    expect(root.querySelector(".m-until")?.textContent).toMatch(/^This phone stays connected until .+\.$/);
  });

  it("is told when it has no room to remember that it is connected", async () => {
    const c = await phone(snapshot());
    c.good.clear();
    await act(async () => { await live.pair("ABCD-EFGH"); });
    expect(said()).not.toContain("no room");
    c.held.set = () => { throw new DOMException("full", "QuotaExceededError"); };
    await act(async () => { await live.pair("ABCD-EFGH"); });
    expect(said()).toContain("This phone has no room to remember the connection. Keep this page open, or you will need a new code.");
  });

  it("is connected by a new link opened in the same tab", async () => {
    const c = await phone(snapshot());
    c.good.clear();
    await act(async () => { await live.refresh(); });
    await until(() => !!root.textContent?.includes("Connect to your Mini"));
    c.location.hash = "#pair=NEW-CODE";
    await act(async () => { globalThis.dispatchEvent(new Event("hashchange")); });
    await settle();
    expect(root.textContent).not.toContain("Connect to your Mini");
    expect(c.fetch.mock.calls.filter(([u]) => u.endsWith("/pair"))).toHaveLength(1);
  });
});

describe("a request answered on the computer a moment before the phone", () => {
  const cases = [
    ["allowed", "Don't allow", "This was allowed already. Your answer changed nothing."],
    ["denied", "Don't allow", "This was answered already, with Don't allow."],
    ["denied", "Allow once", "This was answered already, with Don't allow. Your answer changed nothing."],
    ["expired", "Allow once", "Its time ran out before your answer came, so nothing was done."],
  ] as const;
  it.each(cases)("%s there, then %s here: the phone says what counts, and the card goes", async (there, here, words) => {
    vi.stubGlobal("confirm", () => true);
    const c = await phone(snapshot({ requests: [REQUEST] }));
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="tab"]')].find((t) => t.textContent?.includes("Needs you"))!.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 600)); });
    c.status.set("rq1", there);
    await act(async () => { [...root.querySelectorAll<HTMLElement>("article button")].find((b) => b.textContent?.trim() === here)!.click(); });
    await settle();
    expect(said()).toContain(words);
    expect(root.querySelector("article")).toBeNull();
    expect(c.answered).toEqual([]);
    vi.unstubAllGlobals();
  });
});
