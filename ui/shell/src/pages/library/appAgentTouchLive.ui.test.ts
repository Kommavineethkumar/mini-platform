// @vitest-environment happy-dom
// Round two hundred and ninety-eight: an app's Agents in this app list keeps every yes it showed when it reads the ledger again.
// It does not page: each read is every line the host keeps (at most 500), and it reads again on its own presses (Revoke, Undo,
// Ask me first) and when the page asks (`readAgain`, after Don't allow any of it). With 300 yeses for Notes, a yes added, one
// for another app and a Revoke here keep every row shown, each once (the revoked one as its Undo row), and only changed rows draw.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, options, render, type VNode } from "preact";
import { act } from "preact/test-utils";
import type { TrustLine as HostTrustLine } from "@mini/types";
import { invalidateLoadCache } from "../common/hooks";
import { resetLabsForTest } from "../../state/labs";
import { AppAgentTouch } from "./AppAgentTouch";

const DAY = 86_400_000;
const APP = "dev.mini.notes";
const N = 300;
const ACTIONS = Array.from({ length: 12 }, (_, i) => ({ id: `notes.a${i}.v1`, title: `Action ${i}`, sideEffect: ["none", "local", "external", "destructive"][i % 4] }));
let root: HTMLElement;
let lines: HostTrustLine[] = [];
let reads = 0;

/** Yes `i` for one of Notes' actions (or `action`), each ending a day after the one before. */
const line = (i: number, o: Partial<HostTrustLine> = {}): HostTrustLine => ({
  id: `rule:r${i}`, ref: { store: "rule", id: `r${i}` }, source: "you", decision: "allow",
  who: { kind: "agent", name: "the agent" }, kind: "edit", action: ACTIONS[i % ACTIONS.length].id, where: "*", whereLabel: "Anywhere",
  scope: { kind: "everywhere", label: "Everywhere" }, risk: "medium", givenAt: Date.now() - 3 * DAY,
  expiresAt: Date.now() + (5 + i) * DAY, endsWith: "time", revocable: "now", status: "active", ...o,
}) as HostTrustLine;

const client = {
  trust: vi.fn(async () => { reads++; return { lines: structuredClone(lines) }; }),
  revokeTrust: vi.fn(async (id: string) => { lines = lines.filter((l) => l.id !== id); return {}; }),
  restoreTrust: vi.fn(async () => ({})),
};

let rowsDrawn = 0;
const before = options.diffed;
beforeEach(() => {
  resetLabsForTest();
  invalidateLoadCache();
  lines = Array.from({ length: N }, (_, i) => line(i));
  reads = 0; rowsDrawn = 0;
  for (const f of Object.values(client)) f.mockClear();
  options.diffed = (v: VNode) => { if (v.type === "li" && (v.props as Record<string, unknown>)["data-testid"] === "app-agent") rowsDrawn++; before?.(v); };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { options.diffed = before; act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); invalidateLoadCache(); });

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
/** Wait, a task at a time and for at most `ms`, until `done`. */
const until = async (done: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!done() && Date.now() < end) await flush(); expect(done()).toBe(true); };
const yesIds = () => [...root.querySelectorAll<HTMLElement>('[data-testid="app-agent"]')].map((r) => r.dataset.line ?? "");
const revokedIds = () => [...root.querySelectorAll<HTMLElement>('[data-testid="app-agent-revoked"]')].map((r) => r.dataset.line ?? "");
const list = (readAgain: number) => h(AppAgentTouch, { appId: APP, appName: "Notes", actions: ACTIONS, api: client as never, notify: vi.fn(), onYeses: () => {}, readAgain });
/** The page asks the list to read the ledger again, and the read lands. */
const readAgain = async (k: number) => {
  const n = reads;
  act(() => render(list(k), root));
  await until(() => reads > n);
  await flush(); await flush();
};
const keptAll = (was: string[]) => {
  const now = [...yesIds(), ...revokedIds()];
  expect(new Set(now).size).toBe(now.length);
  expect(was.filter((id) => !now.includes(id))).toEqual([]);
};

describe("an app's Agents in this app list, read again after every row is drawn", () => {
  it("keeps every yes it showed, each once, and draws only the rows that changed", async () => {
    act(() => render(list(0), root));
    await until(() => yesIds().length === N);
    const shown = yesIds();

    // A yes for Notes added elsewhere: one row more, drawn alone.
    lines = [...lines, line(1000)];
    rowsDrawn = 0;
    await readAgain(1);
    await until(() => yesIds().length === N + 1);
    keptAll(shown);
    expect(rowsDrawn).toBe(1);

    // A yes for another app: nothing here changes or is drawn.
    lines = [...lines, line(1001, { action: "mail.send.v1", kind: "send" })];
    rowsDrawn = 0;
    await readAgain(2);
    expect(yesIds()).toHaveLength(N + 1);
    keptAll(shown);
    expect(rowsDrawn).toBe(0);

    // Revoke far down: the host no longer lists it as a yes, and the list shows it as revoked with its Undo, once.
    const revoke = root.querySelector<HTMLButtonElement>('[data-line="rule:r250"] button');
    expect(revoke?.textContent).toBe("Revoke");
    const n = reads;
    await act(async () => { revoke?.click(); });
    await until(() => reads > n && revokedIds().includes("rule:r250"));
    expect(yesIds()).not.toContain("rule:r250");
    keptAll(shown);
    expect(yesIds()).toHaveLength(N);
  });
});
