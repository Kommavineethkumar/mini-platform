// @vitest-environment happy-dom
// Several of the Agent's chats and bots at once: the notice, the island's row and the card each say which one asks
// (state/askedIn.ts), and never for a private chat or while somebody else may be looking.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest } from "@mini/types";

const stack = vi.hoisted(() => ({ props: [] as { items: { id: string; sub?: string }[] }[] }));
vi.mock("@mini/kit", async (importOriginal) => {
  const kit = await importOriginal<typeof import("@mini/kit")>();
  return { ...kit, ToastStack: (p: never) => { stack.props.push(p); return null; } };
});
vi.mock("../frame/sidebar/commands", () => ({ sidebarCommand: vi.fn() }));
const side = vi.hoisted(() => ({ rows: [] as unknown[] }));
vi.mock("./sidebar", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./sidebar")>();
  return { ...mod, entries: { get value() { return side.rows; }, peek: () => side.rows, subscribe: () => () => undefined } };
});

import { ApprovalCardBody } from "../frame/ApprovalCard";
import { Toasts } from "../frame/Overlays";
import { askMeta } from "../frame/tideAsks";
import { askedIn, inWords } from "./askedIn";
import type { SbEntry } from "./sidebarModel";
import { dismissedRequests, pendingRequests, toasts } from "./store";
import { cardFor } from "./trustModel";

const AGENT = "dev.mini.agent";
const row = (id: string, title: string, o: Partial<SbEntry> = {}): SbEntry => ({ appId: AGENT, id, kind: "chat", title, ...o }) as SbEntry;
const ask = (runId: string, o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
  id: `req_${runId}`, kind: "action", action: "notes.create.v1", appId: "dev.mini.notes", actor: { kind: "agent", runId, appId: AGENT }, summary: "Agent wants to create a note (Notes)",
  risk: "low", status: "pending", limits: {}, createdAt: Date.now() - 1000, expiresAt: Date.now() + 600_000, routedTo: "user", detail: { input: { text: "x" } }, ...o,
}) as ApprovalRequest;
const rows = [row("chat_1", "Scribe"), row("run:r1", "Work Alpha", { kind: "run", parentId: "chat_1" }), row("run:r2", "Plan the launch", { kind: "run" })];

let root: HTMLElement;
beforeEach(() => { side.rows = rows; stack.props = []; toasts.value = []; dismissedRequests.value = new Set(); root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); pendingRequests.value = []; });

it("names the bot or chat above the run, else the run, and nothing for a private one or an unknown run", () => {
  expect(askedIn(ask("r1"), rows)).toBe("Scribe");
  expect(askedIn(ask("r2"), rows)).toBe("Plan the launch");
  expect(askedIn(ask("r9"), rows)).toBeUndefined();
  expect(askedIn(ask("r1"), [row("chat_1", "Scribe", { private: true }), rows[1] as SbEntry])).toBeUndefined();
  expect(askedIn(ask("r2"), [row("run:r2", "Plan", { redacted: true })])).toBeUndefined();
  expect(askedIn(ask("r1", { actor: { kind: "app", appId: "dev.mini.agent" } }), rows)).toBeUndefined();
  expect(askedIn(ask("r2"), [row("run:r2", `Say “yes” ${"long ".repeat(20)}`)])).toMatch(/^Say "yes" long .{10,24}…$/);
});

it("says it in the notices, the tray and the card, so two alike can be told apart", () => {
  pendingRequests.value = [ask("r1"), ask("r2")];
  act(() => render(h(Toasts, {}), root));
  const subs = (stack.props.at(-1)?.items ?? []).filter((t) => String(t.id).startsWith("req:")).map((t) => t.sub);
  expect(subs).toHaveLength(2);
  expect(subs.some((s) => s?.startsWith("In “Scribe” · "))).toBe(true);
  expect(subs.some((s) => s?.startsWith("In “Plan the launch” · "))).toBe(true);
  expect(askMeta(ask("r1"), Date.now(), false)).toContain("in “Scribe”");
  expect(askMeta(ask("r1"), Date.now(), true, "Action")).not.toContain("Scribe");
  act(() => render(h(ApprovalCardBody, { card: cardFor(ask("r1")), from: "Scribe" }), root));
  expect(root.querySelector(".ac-top")?.textContent).toContain(inWords("Scribe"));
});
