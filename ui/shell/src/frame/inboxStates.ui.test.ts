// @vitest-environment happy-dom
// The inbox panel's states are the kit's (Empty, StatePanel), so each theme draws them like every other empty, loading
// and error state; its header stays while the rows scroll, and a row's cut text is readable as a tooltip.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { OrgNotification } from "@mini/types";
import { inboxError, inboxItems, inboxLoading, inboxOpen } from "../state/inbox";
import { toItems } from "../state/inboxLogic";
import { contexts } from "../state/store";
import { FrameInbox } from "./Inbox";
import { must } from "../testSupport";

vi.mock("../state/inbox", async (orig) => ({ ...(await orig<typeof import("../state/inbox")>()), wireInbox: vi.fn(), refreshInbox: vi.fn(async () => {}) }));

const LONG_ORG = "Quarterly Planning and Roadmap Review for the Entire Extended Leadership Team";
const team = () => { contexts.value = { local: [], accounts: [{ id: "acct_1", portalUrl: "https://p.example", user: { id: "u", email: "u@example.com", name: "U" }, orgs: [{ id: "org_1", name: LONG_ORG, role: "member", workspaces: [{ id: "acct_1/ws_1", name: "Design", role: "member", projects: [] }] }] }], active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } } as never; };
const note = (i: number): OrgNotification => ({ id: `n${i}`, kind: "message", conversationId: `c${i}`, messageId: `m${i}`, body: "hello", title: "A conversation with a very long title that will not fit on one line of the panel", sender: "Asha", workspaceId: "acct_1/ws_1", projectId: null, createdAt: Date.now() - i * 60_000, readAt: null });

let root: HTMLElement;
const open = () => { act(() => render(h(FrameInbox, {}), root)); act(() => { inboxOpen.value = true; }); return must(document.querySelector<HTMLElement>('[role="dialog"][aria-label="Inbox"]')); };
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); inboxOpen.value = false; inboxItems.value = []; inboxError.value = null; inboxLoading.value = false; contexts.value = null; });
afterEach(() => { act(() => { inboxOpen.value = false; render(null, root); }); root.remove(); contexts.value = null; inboxItems.value = []; inboxError.value = null; inboxLoading.value = false; });

it("without a team, shows what agents have and one quiet row about teams, with no tabs", () => {
  const panel = open();
  expect(panel.querySelector('[role="tablist"]')).toBeNull();
  expect(panel.querySelector(".inbox-name")?.textContent).toBe("Inbox");
  expect(panel.querySelector(".mini-empty .et")).not.toBeNull();
  expect(panel.querySelector(".inbox-offer")?.textContent).toContain("Connect to a team");
});

it("while the first read is under way, shows a loading panel, not the last error or a bare sentence", () => {
  team(); inboxError.value = "The portal did not answer."; inboxLoading.value = true;
  const panel = open();
  expect(panel.querySelector('.flow-state[data-kind="loading"]')?.getAttribute("aria-busy")).toBe("true");
  expect(panel.textContent).not.toContain("The portal did not answer.");
});

it("a failed read says why and offers Try again", () => {
  team(); inboxError.value = "The portal did not answer.";
  const panel = open();
  const err = must(panel.querySelector('.flow-state[data-kind="error"]'));
  expect(err.getAttribute("role")).toBe("alert");
  expect(err.textContent).toContain("The portal did not answer.");
  expect(err.querySelector("button")?.textContent).toBe("Try again");
});

it("an empty inbox says so with the kit's empty state", () => {
  team();
  expect(open().querySelector(".mini-empty .et")?.textContent).toBe("No notifications yet");
});

it("keeps the header outside the scrolling rows, and names what a cut line says", () => {
  team(); inboxItems.value = toItems("acct_1", "org_1", LONG_ORG, Array.from({ length: 30 }, (_, i) => note(i)));
  const panel = open();
  const body = must(panel.querySelector<HTMLElement>(".inbox-body"));
  expect(body.classList.contains("mini-scroll-fade")).toBe(true);
  expect(body.contains(panel.querySelector(".inbox-head"))).toBe(false);
  expect(body.querySelectorAll("[data-inbox-row]").length).toBe(30);
  const line = must(body.querySelector<HTMLElement>(".inbox-line"));
  expect(line.getAttribute("title")).toContain("A conversation with a very long title");
  expect(body.querySelector(".inbox-meta")?.getAttribute("title")).toBeTruthy();
});

it("names the team only where there is more than one it could be", () => {
  team(); inboxItems.value = toItems("acct_1", "org_1", LONG_ORG, [note(1)]);
  const panel = open();
  expect(panel.querySelector(".inbox-org")).toBeNull();
  const tree = must(contexts.value), a = tree.accounts[0];
  act(() => { contexts.value = { ...tree, accounts: [{ ...a, orgs: [...a.orgs, { ...a.orgs[0], id: "org_2", name: "Beta" }] }] }; });
  expect(panel.querySelector(".inbox-org")?.getAttribute("title")).toBe(LONG_ORG);
});

it("a row leaves out the place the reader is in, and its tooltip and its words for a screen reader keep it", () => {
  team();
  const tree = must(contexts.value), row = () => must(document.querySelector<HTMLElement>("[data-inbox-row]")), meta = () => must(row().querySelector<HTMLElement>(".inbox-meta"));
  const name = must(tree.accounts[0].orgs[0].workspaces[0]).name;
  inboxItems.value = toItems("acct_1", "org_1", LONG_ORG, [{ ...note(1), workspaceId: "acct_1/ws_1" }]);
  contexts.value = { ...tree, active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_2" } };
  open();
  expect(meta().textContent).toMatch(new RegExp(` · ${name}$`));
  act(() => { contexts.value = { ...tree, active: { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1" } }; });
  expect(meta().textContent).not.toContain(name);
  expect(meta().title).toContain(name);
  expect(row().getAttribute("aria-label")).toContain(name);
});

it("the organisation's name and the where-and-when line are cut with an ellipsis, not wrapped without limit", () => {
  const css = readFileSync("src/frame/inbox.css", "utf8");
  expect(css).toMatch(/\.inbox-org \{[^}]*text-overflow: ellipsis/);
  expect(css).toMatch(/\.inbox-meta \{[^}]*-webkit-line-clamp: 2/);
  expect(css).toMatch(/\.inbox-body \{[^}]*overflow-y: auto/);
  expect(css).toMatch(/\.inbox-head \{[^}]*gap:/);
});

it("a clicked inbox row shows no focus ring: only keyboard focus does", () => {
  const css = readFileSync("src/frame/inbox.css", "utf8");
  expect(css).toMatch(/\.inbox-row:focus-visible \{[^}]*outline:/);
  // `data-keys` is there only while the last thing used in the panel was a key (Inbox.tsx).
  expect(css.replace(".inbox[data-keys] .inbox-row:focus {", "")).not.toMatch(/\.inbox-row:focus(?!-visible)/);
});

it("the Retry pill and the Tidy checkbox row keep the kit's arrow cursor", () => {
  const rule = (file: string, sel: string) => new RegExp(`${sel} \\{[^}]*\\}`).exec(readFileSync(file, "utf8"))?.[0] ?? "";
  const retry = rule("src/pages/library/library.css", "\\.upd-retry");
  const tidy = rule("src/frame/sidebar/tidy.css", "\\.tidy-tab");
  expect(retry).not.toBe("");
  expect(tidy).not.toBe("");
  expect(retry).not.toMatch(/cursor:/);
  expect(tidy).not.toMatch(/cursor:/);
});
