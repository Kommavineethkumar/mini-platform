import { request as httpRequest } from "node:http";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import type { ResearchPacket } from "../core/share";
import type { PacketRevisionLink } from "../packetRevisionLink";

let versioned = false;
let closureSupported = false;
let prepareSupported = false;
let nextAction: (() => unknown) | undefined;
let discoveryError: Error | undefined;
const failAction = (e: Error) => { nextAction = () => { throw e; }; };
const revisionLink: PacketRevisionLink = { account: "fixture", projectId: "p-1", packetId: "existing-packet-uuid", snapshotId: "saved-revision-2", revision: 2 };
let revisionFixture = false;
let fixtureLatest = 2;
let fixtureAuthor = "me";
let fixtureUser = "me";
const originalPage = { url: "https://old.example/pricing", title: "Original pricing", note: "Original note", excerpt: "Original exact quote",
  kind: "quote", addedAt: 1, capturedAt: 2, pageHash: "f1:0123456789abcdef" };
type PostBody = { content: string; submissionId?: string; baseRevision?: number; [key: string]: unknown };
type PortalReply = { content: string; receipt: { snapshotId: string } };
const request = vi.fn(async (_account: string, method: string, path: string, _body?: PostBody) => {
  if (path === "/me" && discoveryError) { const error = discoveryError; discoveryError = undefined; throw error; }
  if (path === "/me") return { user: { id: fixtureUser }, researchPacketRevisions: versioned, researchPacketClosure: closureSupported ? 1 : undefined, researchPacketPrepareReceipt: prepareSupported ? 1 : undefined, orgs: [{ id: "org-1", name: "Pilot", workspaces: [{ id: "ws-1", name: "Working", projects: [{ id: "p-1", name: "Research" }, { id: "p-2", name: "Other project" }] }] }] };
  if (nextAction) { const next = nextAction; nextAction = undefined; return next(); }
  if (revisionFixture && method === "GET" && path === "/snapshots/saved-revision-2") return {
    snapshot: { id: revisionLink.snapshotId, projectId: "p-1", createdBy: { id: fixtureAuthor }, packetLineage: { packetId: revisionLink.packetId, revision: 2 } },
    content: JSON.stringify({ type: "research-packet", version: 1, title: "Original packet", revision: 2, entries: [originalPage] }),
  };
  if (revisionFixture && method === "GET" && path.endsWith(revisionLink.packetId)) return { packetId: revisionLink.packetId,
    revisions: [{ snapshotId: fixtureLatest === 2 ? revisionLink.snapshotId : "different-revision", revision: fixtureLatest, readable: true }] };
  if (versioned) return { packetId: path.split("/")[4], receipt: { snapshotId: "saved-1", revision: (_body?.baseRevision ?? 0) + 1, publishedAt: 1, readable: true } };
  if (method !== "POST") throw new Error("Unexpected read");
  return { snapshot: { id: "packet-1" }, path: "/fixture/packet-1" };
});
const tabs = signal({ tabs: [{ id: "one", title: "Fixture A", url: "https://fixture.invalid/a", private: false }] });
const bookmarks = signal({ items: [] });
const initialContext = { account: "fixture", workspace: "workspace1" };
type TestContext = typeof initialContext & { org?: string; project?: string };
const subscribers = new Set<(value: TestContext) => void>();
const stored = new Map<string, unknown>();
const compareExchange = vi.fn(async (key: string, expected: unknown, replacement: unknown, workspace: string) => {
  if (workspace !== client.context.workspace) throw new Error("workspace changed");
  const scoped = `${workspace}:${key}`;
  if (JSON.stringify(stored.get(scoped)) !== JSON.stringify(expected)) return false;
  if (replacement === undefined) stored.delete(scoped);
  else stored.set(scoped, structuredClone(replacement));
  return true;
});
type Batch = { expectedWorkspace: string; checks: Record<string, { present: boolean; value?: unknown }>;
  entries: Record<string, unknown>; deleteKeys: string[] };
const compareMany = vi.fn(async (capability: string, op: string, batch: Batch) => {
  if (capability !== "storage.kv" || op !== "compareExchangeMany" || batch.expectedWorkspace !== client.context.workspace) {
    throw new Error("atomic storage unavailable");
  }
  const key = (k: string) => `${batch.expectedWorkspace}:${k}`;
  const swapped = Object.entries(batch.checks).every(([k, expected]) => expected.present
    ? stored.has(key(k)) && JSON.stringify(stored.get(key(k))) === JSON.stringify(expected.value) : !stored.has(key(k)));
  if (swapped) {
    for (const [k, value] of Object.entries(batch.entries)) stored.set(key(k), structuredClone(value));
    for (const k of batch.deleteKeys) stored.delete(key(k));
  }
  return { swapped };
});
const client = {
  context: initialContext as TestContext, portal: { request }, cap: compareMany,
  on: (_name: string, handler: (value: TestContext) => void) => {
    subscribers.add(handler);
    return () => subscribers.delete(handler);
  },
  kv: {
    async get<T = unknown>(key: string, workspace: string = initialContext.workspace): Promise<T | undefined> {
      if (workspace !== client.context.workspace) throw new Error("workspace changed");
      return structuredClone(stored.get(`${workspace}:${key}`)) as T | undefined;
    },
    compareExchange,
  },
};
vi.mock("../mini", () => ({ mini: client }));
vi.mock("../state", () => ({ tabs, bookmarks }));
const copyText = vi.fn(async (_text: string) => true);
vi.mock("../tabActions", () => ({ copyText, useOcclusion: vi.fn() }));
const { PacketDialog } = await import("./PacketDialog");
const { PacketSendChecks } = await import("./PacketSendChecks");
const { makePacketDraft, replacePacketDraft, readPacketDraft, reservePacketDraftSend, releasePacketDraftSend, readDraftPreparation } = await import("../packetDraftJournal");
const { packetSendKey } = await import("../packetSendJournal");

let root: HTMLElement;
let excerpt: string | undefined;
const preview = () => document.querySelector('[aria-label="What will be sent"]');
const send = async (wait = true, expectedDisabled = false) => {
  const button = await vi.waitFor(() => {
    const found = [...document.querySelectorAll("button")].find((b) => /^Send(?: (?:new|revised) packet)?$/.test(b.textContent?.trim() ?? ""));
    expect(found, "Send button").toBeDefined();
    expect(found?.disabled, "Send button readiness").toBe(expectedDisabled);
    return need(found, "found");
  });
  const before = posts().length;
  await act(async () => { button?.click(); });
  if (wait) await vi.waitFor(() => expect(posts().length > before ||
    ![...document.querySelectorAll("button")].some(b => b.textContent === "Sending…")).toBe(true));
};
const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
const click = async (label: string) => {
  const button = await vi.waitFor(() => {
    const found = [...document.querySelectorAll("button")].find((b) => b.textContent === label);
    expect(found, label).toBeDefined();
    expect(found?.disabled, label).toBe(false);
    return need(found, "found");
  });
  await act(async () => { button.click(); });
};

async function openDialog(pick = true) {
  await act(async () => { render(null, root); });
  await act(async () => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose: () => {} }), root); });
  if (!pick) return;
  const choice = document.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]');
  expect(choice).not.toBeNull();
  await act(async () => { choice?.click(); });
}

beforeEach(async () => {
  request.mockClear();
  copyText.mockClear();
  compareExchange.mockClear();
  compareMany.mockClear();
  stored.clear();
  client.context = initialContext;
  versioned = false; nextAction = undefined; discoveryError = undefined;
  closureSupported = false; prepareSupported = false; revisionFixture = false; fixtureLatest = 2; fixtureAuthor = "me"; fixtureUser = "me";
  excerpt = "Current article text";
  root = document.createElement("div");
  document.body.appendChild(root);
  await openDialog();
});
afterEach(() => { render(null, root); root.remove(); });

it.each([false, true])("does not prepare or send after Cancel (versioned: %s)", async (withHistory) => {
  versioned = withHistory;
  const onClose = vi.fn();
  await act(() => { render(null, root); });
  await act(() => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose }), root); });
  const page = need(root.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]'), "page choice");
  await act(() => page.click());
  const label = withHistory ? "Send new packet" : "Send";
  const send = await vi.waitFor(() => {
    const found = [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === label);
    expect(found?.disabled).toBe(false);
    return need(found, label);
  });
  const cancel = need([...document.querySelectorAll("button")].find(button => button.textContent?.trim() === "Cancel"), "Cancel");
  const before = request.mock.calls.length;
  await act(() => { cancel.click(); send.click(); cancel.click(); });
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(request.mock.calls).toHaveLength(before);
  expect(posts()).toEqual([]);
  expect(stored.size).toBe(0);
});

it("asks for a new review when a long-open standalone draft can now be sent with history", async () => {
  expect(preview()?.textContent).toContain("standalone copy");
  versioned = true;
  await send();
  expect(posts()).toHaveLength(0);
  expect(stored.size).toBe(0);
  expect(preview()?.textContent).toContain("This starts a new packet");
  expect(preview()?.textContent).toContain("Current article text");
  expect(document.body.textContent).toContain("Review the updated preview");
  await send();
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[2]).toContain("/research-packets/");
});

it("keeps the reviewed draft when the Portal capability check is unavailable", async () => {
  discoveryError = new Error("Fixture connection timed out");
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Couldn’t check the destination"));
  expect(preview()?.textContent).toContain("Current article text");
  expect(posts()).toHaveLength(0);
  expect(stored.size).toBe(0);
});

it("shows the exact excerpt and URL before POST, and posts the previewed content", async () => {
  expect(preview()?.textContent).toContain("https://fixture.invalid/a");
  expect(preview()?.textContent).toContain("Current article text");
  expect(posts()).toHaveLength(0);
  await send();
  expect(posts()).toHaveLength(1);
  const first = posts()[0];
  if (!first) throw new Error("no post");
  const [account, , path, body] = first;
  expect(account).toBe("fixture");
  expect(path).toBe("/orgs/org-1/snapshots");
  expect(body).toMatchObject({ visibility: "org", projectId: "p-1" });
  const packet: ResearchPacket = JSON.parse(body?.content ?? "");
  expect(packet.entries).toMatchObject([{ url: "https://fixture.invalid/a", title: "Fixture A", excerpt: "Current article text" }]);
});

it("does not send a Browser packet while its title or note is still composing", async () => {
  const titleLabel = need([...root.querySelectorAll("label")].find(label => label.textContent === "Title"), "title label");
  const title = need(document.getElementById(titleLabel.htmlFor) as HTMLInputElement | null, "title");
  const note = need(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "page note");
  const action = () => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Send"), "Send");
  await vi.waitFor(() => expect(action().disabled).toBe(false));
  const before = request.mock.calls.length;
  const fire = (field: HTMLInputElement, event: string) => field.dispatchEvent(new Event(event, { bubbles: true }));
  await act(() => { fire(title, "compositionstart"); action().click(); });
  expect(request.mock.calls).toHaveLength(before);
  await act(() => { title.value = "最初の調査"; fire(title, "compositionend"); });
  await act(() => { fire(note, "compositionstart"); action().click(); });
  expect(request.mock.calls).toHaveLength(before);
  expect(posts()).toEqual([]);
  await act(() => { note.value = "このページを確認"; fire(note, "compositionend"); action().click(); });
  expect(posts()).toEqual([]);
  await send();
  expect(posts()).toHaveLength(1);
  const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
  expect(packet.title).toBe("最初の調査");
  expect(packet.entries[0]?.note).toBe("このページを確認");
});

it.each(["header Close", "Cancel", "Escape"] as const)("keeps exact packet text composition open on %s", async (action) => {
  const onClose = vi.fn(() => { render(null, root); });
  await act(() => { render(null, root); });
  await act(() => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose }), root); });
  const label = need([...root.querySelectorAll("label")].find(l => l.textContent === "Title"), "title label");
  const title = need(root.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`), "title input");
  const selected = need(root.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]'), "packet page");
  await act(() => { selected.click(); });
  const note = need(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "page note");
  const input = action === "Escape" ? note : title;
  const close = need([...root.querySelectorAll("button")].find(b => action === "Cancel" ? b.textContent === "Cancel" : b.getAttribute("aria-label") === "Close"), "close control");
  const attemptClose = () => action === "Escape"
    ? input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }))
    : close.click();
  const before = request.mock.calls.length;
  input.focus();
  await act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    attemptClose(); // Before repaint and, for Escape, without an event-level composing flag.
    input.value = "調査";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(input.isConnected && document.activeElement === input).toBe(true);
  expect(input.value).toBe("調査");
  expect(selected.checked).toBe(true);
  expect([...root.querySelectorAll('[role="status"]')].some(p => p.textContent === "Finish typing before closing the packet.")).toBe(true);
  await act(() => {
    input.value = "調査ノート";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(input.value).toBe("調査ノート");
  expect(root.textContent).not.toContain("Finish typing before closing the packet.");
  expect(onClose).not.toHaveBeenCalled();
  await click("Cancel");
  expect(onClose).toHaveBeenCalledOnce();
  expect(request.mock.calls).toHaveLength(before);
  expect(posts()).toEqual([]);
  expect(stored.size).toBe(0);
});

const passivePacketClose = (action: "header Close" | "backdrop" | "Escape", field: HTMLInputElement) => {
  if (action === "Escape") {
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  } else {
    const selector = action === "backdrop" ? ".mini-scrim" : 'button[aria-label="Close"]';
    need(root.querySelector<HTMLElement>(selector), action).click();
  }
};

it.each(["header Close", "backdrop", "Escape"] as const)("retains completed packet edits after %s, then honors Cancel", async (action) => {
  const onClose = vi.fn(() => render(null, root));
  await act(async () => { render(null, root); });
  await act(async () => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose }), root); });
  const field = (name: string) => need(root.querySelector<HTMLInputElement>(name), name);
  const label = need([...root.querySelectorAll("label")].find(l => l.textContent === "Title"), "title label");
  const title = field(`#${CSS.escape(label.htmlFor)}`);
  const selected = field('[aria-label="Pages to include"] input[type="checkbox"]');
  await act(() => selected.click());
  const note = field('input[aria-label="Note for Fixture A"]');
  await vi.waitFor(() => expect(preview()).not.toBeNull());
  const retiredSend = need([...root.querySelectorAll("button")].find(b => b.textContent === "Send"), "Send");
  const before = request.mock.calls.length;
  note.focus();
  await act(() => {
    title.value = "A selected packet";
    title.dispatchEvent(new InputEvent("input", { bubbles: true }));
    note.value = "Keep my exact note";
    note.dispatchEvent(new InputEvent("input", { bubbles: true }));
    passivePacketClose(action, note);
  });

  expect(onClose).not.toHaveBeenCalled();
  expect(field('input[aria-label="Note for Fixture A"]')).toBe(note);
  expect(note.value).toBe("Keep my exact note");
  expect(title.value).toBe("A selected packet");
  expect(selected.checked).toBe(true);
  expect(root.textContent).toContain("Your packet edits are still here. Use Cancel to close without sending.");
  await click("Cancel");
  await act(() => retiredSend.click());
  expect(onClose).toHaveBeenCalledOnce();
  expect(request.mock.calls).toHaveLength(before);
  expect(stored.size).toBe(0);
  expect(compareExchange).not.toHaveBeenCalled();
  expect(compareMany).not.toHaveBeenCalled();
  expect(copyText).not.toHaveBeenCalled();
});

it("retains a first completed packet edit before repaint", async () => {
  const onClose = vi.fn(() => render(null, root));
  await act(async () => { render(null, root); });
  await act(async () => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose }), root); });
  const label = need([...root.querySelectorAll("label")].find(l => l.textContent === "Title"), "title label");
  const title = need(root.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`), "title");
  const before = request.mock.calls.length;
  await act(() => {
    title.value = "First title edit";
    title.dispatchEvent(new InputEvent("input", { bubbles: true }));
    passivePacketClose("header Close", title);
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(title.isConnected && title.value === "First title edit").toBe(true);
  expect(request.mock.calls).toHaveLength(before);
  expect(stored.size).toBe(0);
});

it.each(["header Close", "backdrop", "Escape"] as const)("still closes an untouched packet on %s", async (action) => {
  const onClose = vi.fn(() => render(null, root));
  await act(async () => { render(null, root); });
  await act(async () => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose }), root); });
  const label = need([...root.querySelectorAll("label")].find(l => l.textContent === "Title"), "title label");
  const title = need(root.querySelector<HTMLInputElement>(`#${CSS.escape(label.htmlFor)}`), "title");
  const before = request.mock.calls.length;
  title.focus();
  await act(() => passivePacketClose(action, title));
  expect(onClose).toHaveBeenCalledOnce();
  expect(request.mock.calls).toHaveLength(before);
  expect(stored.size).toBe(0);
});

it("keeps the last checked state when a Browser packet page is toggled twice before repaint", async () => {
  await openDialog(false);
  const page = need(root.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]'), "page choice");
  await act(() => { page.click(); page.click(); });
  expect(page.checked).toBe(false);
  expect(preview()).toBeNull();
  expect(posts()).toEqual([]);
  await act(() => page.click());
  expect(page.checked).toBe(true);
  expect(preview()?.textContent).toContain("Nothing was left out.");
  await send();
  expect(posts()).toHaveLength(1);
  const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
  expect(packet.entries).toHaveLength(1);
});

it("does not share the old packet preview after the author turns off excerpts before repaint", async () => {
  const option = need([...root.querySelectorAll("label")].find(label => label.textContent?.includes("Save a short excerpt"))?.querySelector<HTMLInputElement>('input[type="checkbox"]'), "excerpt toggle");
  const note = need(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "page note");
  const action = await vi.waitFor(() => {
    const send = [...root.querySelectorAll("button")].find(button => button.textContent?.trim() === "Send");
    expect(send?.disabled).toBe(false);
    return need(send, "Send");
  });
  const before = request.mock.calls.length;
  await act(() => {
    option.click();
    note.value = "Links and latest notes only";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    action.click();
  });
  expect(request.mock.calls).toHaveLength(before);
  expect(posts()).toHaveLength(0);
  expect(stored.size).toBe(0);
  expect(preview()?.textContent).toContain("Link only");
  expect(preview()?.textContent).not.toContain("Current article text");
  expect(preview()?.textContent).toContain("Links and latest notes only");
  await send();
  expect(posts()).toHaveLength(1);
  const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
  expect(packet.entries[0]).not.toHaveProperty("excerpt");
  expect(packet.entries[0]?.note).toBe("Links and latest notes only");
});

it("saves a private Browser draft only after the note has finished composing", async () => {
  const label = "Save draft on this device";
  const save = await vi.waitFor(() => {
    const button = [...document.querySelectorAll("button")].find(b => b.textContent === label);
    expect(button?.disabled).toBe(false);
    return need(button, label);
  });
  const note = need(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "page note");
  const before = request.mock.calls.length;
  const fire = (name: string) => note.dispatchEvent(new Event(name, { bubbles: true }));
  await act(async () => { fire("compositionstart"); save.click(); });
  expect(request.mock.calls).toHaveLength(before);
  expect(stored.size).toBe(0);
  await act(() => { note.value = "プライベートノート"; fire("compositionend"); save.click(); });
  expect(stored.size).toBe(0);
  await click(label);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device"));
  expect([...stored.values()]).toEqual([expect.objectContaining({ pages: [expect.objectContaining({ note: "プライベートノート" })] })]);
  expect(posts()).toEqual([]);
});

it("does not save an old private packet draft when the note changes before repaint", async () => {
  const label = "Save draft on this device";
  const save = await vi.waitFor(() => {
    const button = [...root.querySelectorAll("button")].find(b => b.textContent === label);
    expect(button?.disabled).toBe(false);
    return need(button, label);
  });
  const note = need(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "page note");
  const before = request.mock.calls.length;
  await act(async () => {
    note.value = "The current private note";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    save.click();
  });
  expect(request.mock.calls).toHaveLength(before);
  expect(compareExchange).not.toHaveBeenCalled();
  expect(stored.size).toBe(0);
  expect(document.body.textContent).toContain("The draft just changed");
  await click(label);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Nothing was sent."));
  expect(compareExchange).toHaveBeenCalledTimes(1);
  expect(JSON.stringify([...stored.values()])).toContain("The current private note");
  expect(posts()).toHaveLength(0);
});

it("does not post a stale preview; the user must review and send the refreshed link-only packet", async () => {
  excerpt = undefined; // Reader's source changed before the click but its new value has not rendered yet.
  await send();
  expect(posts()).toHaveLength(0);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Review the updated preview");
  expect(preview()?.textContent).toContain("Link only");
  expect(preview()?.textContent).not.toContain("Current article text");
  await send();
  expect(posts()).toHaveLength(1);
  const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
  expect(packet.entries[0]).toMatchObject({ url: "https://fixture.invalid/a" });
  expect(packet.entries[0]).not.toHaveProperty("excerpt");
});

it.each([false, true])("keeps a temporarily excluded note only for the same excerpt (changed: %s)", async (changed) => {
  const field = () => need(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "page note");
  const pick = () => need(root.querySelector<HTMLInputElement>('fieldset[aria-label="Pages to include"] input[type="checkbox"]'), "page checkbox");
  await act(() => {
    field().value = "My in-progress note";
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const latest = "My in-progress note with a final detail";
  await act(() => {
    field().value = latest;
    field().dispatchEvent(new Event("input", { bubbles: true }));
    pick().click();
  });
  expect(pick().checked).toBe(false);
  expect(preview()?.textContent ?? "").not.toContain(latest);
  if (changed) await act(() => {
    excerpt = "Replacement text from the same address";
    render(h(PacketDialog, { excerptOf: () => excerpt, onClose: () => {} }), root);
  });
  await act(() => pick().click());
  expect(field().value).toBe(changed ? "" : latest);
  expect(posts()).toHaveLength(0);
});

it("keeps a note on the page the author picked when the same tab navigates", async () => {
  const original = tabs.value;
  const group = () => document.querySelector('[aria-label="Pages to include"]');
  const note = group()?.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]');
  expect(note).toBeTruthy();
  try {
    await act(async () => {
      need(note, "note").value = "Applies only to the first page";
      need(note, "note").dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(preview()?.textContent).toContain("Applies only to the first page");
    await act(async () => { tabs.value = { tabs: [{ ...need(original.tabs[0], "original.tabs[0]"), title: "Fixture B", url: "https://fixture.invalid/b" }] }; });
    await vi.waitFor(() => expect(group()?.textContent).toContain("Fixture B"));
    expect(preview()?.textContent ?? "").not.toContain("Applies only to the first page");
    expect(group()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(false);
    expect(document.querySelector('[aria-label="Selected pages that changed"]')?.textContent).toContain("Applies only to the first page");
    expect(preview()).toBeNull();
    await send(true, true);
    expect(posts()).toHaveLength(0);

    await click("Remove Fixture A from packet");
    await act(async () => { group()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
    expect(preview()?.textContent).toContain("https://fixture.invalid/b");
    expect(preview()?.textContent).not.toContain("Applies only to the first page");
    await send();
    expect(posts()).toHaveLength(1);
    const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
    expect(packet.entries).toHaveLength(1);
    expect(packet.entries[0]).toMatchObject({ url: "https://fixture.invalid/b" });
    expect(packet.entries[0]).not.toHaveProperty("note");
  } finally { await act(async () => { tabs.value = original; }); }
});


it("requires a new selection before replacing a selected page's excerpt at the same address", async () => {
  const group = () => document.querySelector('[aria-label="Pages to include"]');
  const note = () => group()?.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]');
  expect(note()).toBeTruthy();
  await act(async () => {
    need(note(), "note()").value = "ALPHA note";
    need(note(), "note()").dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(preview()?.textContent).toContain("Current article text");
  await act(async () => {
    excerpt = "BRAVO replacement excerpt";
    render(h(PacketDialog, { excerptOf: () => excerpt, onClose: () => {} }), root);
  });
  expect(preview()).toBeNull();
  expect(document.querySelector('[aria-label="Selected pages that changed"]')?.textContent).toContain("ALPHA note");
  await send(true, true);
  expect(posts()).toHaveLength(0);
  await click("Remove Fixture A from packet");
  await act(async () => { group()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
  expect(note()?.value).toBe("");
  expect(preview()?.textContent).toContain("BRAVO replacement excerpt");
  await send();
  expect(posts()).toHaveLength(1);
  const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
  expect(packet.entries).toMatchObject([{ url: "https://fixture.invalid/a", excerpt: "BRAVO replacement excerpt" }]);
  expect(packet.entries[0]).not.toHaveProperty("note");
});

it("confirms the legacy destination as a standalone packet, and disables edits until Portal answers", async () => {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Title"]')
    ?? document.querySelector<HTMLInputElement>('label[for] + input[type="text"]')
    ?? [...document.querySelectorAll("input")].find((i) => i.value === "Research packet");
  if (!input) throw new Error("No title field");
  await act(async () => { input.value = "Receipt verification"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const project = document.querySelector("select");
  if (!project) throw new Error("No project picker");
  let finish = () => {};
  const pending = new Promise<Awaited<ReturnType<typeof request>>>((resolve) => {
    finish = () => resolve({ snapshot: { id: "saved-packet" }, path: "/fixture/saved-packet" });
  });
  nextAction = () => pending;
  await send();
  expect(posts()).toHaveLength(1);
  const packet: ResearchPacket = JSON.parse(posts()[0]?.[3]?.content ?? "");
  try {
    expect(project.disabled).toBe(true);
    expect(input.disabled).toBe(true);
    expect([...document.querySelectorAll("button")].find((b) => b.textContent === "Cancel")?.disabled).toBe(true);
  } finally {
    await act(async () => { finish(); await pending; });
  }
  expect(posts()[0]?.[3]).toMatchObject({ projectId: "p-1" });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Packet sent"));
  expect(document.body.textContent).toContain("can view “Research”");
  expect(packet.revision).toBe(1);
  expect(document.body.textContent).toContain("standalone packet");
  expect(document.body.textContent).not.toContain("This is revision");
});

it("sends two explicitly new packets with the same title as independent Portal histories", async () => {
  versioned = true;
  await openDialog();
  expect(preview()?.textContent).toContain("This starts a new packet");
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("This is revision 1."));
  await click("Done");
  await vi.waitFor(() => expect(stored.size).toBe(0));
  await openDialog();
  await send();
  await vi.waitFor(() => expect(posts()).toHaveLength(2));
  const [first, second] = posts();
  expect(first?.[2]).toMatch(/^\/projects\/p-1\/research-packets\/[0-9a-f-]+$/);
  expect(second?.[2]).not.toBe(first?.[2]);
  expect(first?.[3]?.submissionId).not.toBe(second?.[3]?.submissionId);
  expect(first?.[3]).toMatchObject({ baseRevision: 0, title: "Research packet", entries: [{ excerpt: "Current article text" }] });
  expect(second?.[3]?.title).toBe(first?.[3]?.title);
});

it("checks an uncertain send with GET, never falling back or issuing a second write", async () => {
  versioned = true;
  await openDialog();
  failAction(new Error("Response lost"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  const first = posts()[0];
  if (!first) throw new Error("no post");
  const [account, , path, body] = first;
  expect(stored.size).toBe(1);
  expect([...stored.values()]).toEqual([{
    projectId: "p-1", packetId: path.split("/").at(-1), submissionId: body?.submissionId, baseRevision: 0,
  }]);
  await openDialog(false);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  expect(request.mock.calls.filter(([, method, path]) => method === "GET" && path.includes("/submissions/"))).toHaveLength(0);
  const check = [...document.querySelectorAll("button")].find((b) => b.textContent === "Check Portal");
  expect(check).toBeDefined();
  failAction(Object.assign(new Error("Not visible"), { status: 404 }));
  await act(async () => { check?.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Nothing was sent again"));
  expect(posts()).toHaveLength(1);
  await act(async () => { check?.click(); });
  expect(request.mock.calls.slice(-2)).toEqual([
    [account, "GET", `${path}/submissions/${body?.submissionId}`],
    [account, "GET", `${path}/submissions/${body?.submissionId}`],
  ]);
  expect(posts()).toHaveLength(1);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Packet sent"));
  expect(document.body.textContent).toContain("This is revision 1.");
  await click("Done");
  await vi.waitFor(() => expect(stored.size).toBe(0));
});

it("keeps the preview on a refused versioned send without trying the legacy route", async () => {
  versioned = true;
  await openDialog();
  failAction(Object.assign(new Error("Project is no longer available"), { status: 404 }));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Project is no longer available"));
  expect(preview()?.textContent).toContain("Current article text");
  expect(posts()).toHaveLength(1);
  expect(posts()[0]?.[2]).toContain("/research-packets/");
  expect(document.body.textContent).not.toContain("Packet sent");
});

it("only one open draft can reserve the pending slot and the other pane observes it", async () => {
  versioned = true;
  await openDialog();
  const second = document.createElement("div");
  document.body.appendChild(second);
  try {
    await act(async () => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose: () => {} }), second); });
    const boxes = [...document.querySelectorAll<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]')];
    expect(boxes).toHaveLength(2);
    await act(async () => { boxes[1]?.click(); });
    const buttons = await vi.waitFor(() => {
      const enabled = [...document.querySelectorAll("button")].filter((b) => b.textContent === "Send new packet" && !b.disabled);
      expect(enabled).toHaveLength(2);
      return enabled;
    });
    await act(async () => { buttons.forEach((b) => { b.click(); }); });
    // The losing pane can report contention before the winning pane posts.
    await vi.waitFor(() => expect(posts()).toHaveLength(1));
    await vi.waitFor(() => expect(document.body.textContent).toContain("Another Browser view already has a send to check."));
    expect(posts()).toHaveLength(1);
  } finally { await act(async () => { render(null, second); }); second.remove(); }
});

it("does not show or check the previous account's send while another account or workspace is active", async () => {
  versioned = true;
  await openDialog();
  failAction(new Error("Response lost"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  const switchTo = (ctx: TestContext) => act(async () => {
    client.context = ctx;
    for (const subscriber of subscribers) subscriber(ctx);
  });
  await switchTo({ ...initialContext, account: "another" });
  expect(document.body.textContent).not.toContain("Check packet send");
  await switchTo({ ...initialContext, workspace: "workspace2" });
  expect(document.body.textContent).not.toContain("Check packet send");
  await switchTo(initialContext);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  expect(posts()).toHaveLength(1);
});

it("never posts if the local check could not be durably reserved", async () => {
  versioned = true;
  await openDialog();
  compareExchange.mockRejectedValueOnce(new Error("storage offline"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("storage offline"));
  expect(posts()).toHaveLength(0);
});

it("requires an explicit second confirmation to forget a missing receipt, without resending", async () => {
  versioned = true;
  await openDialog();
  failAction(new Error("Response lost"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  failAction(Object.assign(new Error("Not visible"), { status: 404 }));
  await click("Check Portal");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Forget this check"));
  await click("Forget this check…");
  expect(document.body.textContent).toContain("does not cancel the earlier send");
  expect(stored.size).toBe(1);
  const findConfirm = () => [...document.querySelectorAll("button")].find(button => button.textContent === "Forget local check");
  const oldConfirm = need(findConfirm(), "forget confirmation");
  const keep = need([...document.querySelectorAll("button")].find(button => button.textContent === "Keep check"), "keep check");
  await act(async () => { keep.click(); oldConfirm.click(); });
  expect(stored.size).toBe(1);
  await click("Forget this check…");
  await click("Forget local check");
  await vi.waitFor(() => expect(stored.size).toBe(0));
  expect(posts()).toHaveLength(1);
});

it.each(["Check Portal", "Forget local check"] as const)("retires the still-painted %s after closing the saved check", async label => {
  versioned = true;
  const onClose = vi.fn();
  const mount = async () => {
    await act(() => { render(null, root); });
    await act(() => { render(h(PacketDialog, { excerptOf: () => excerpt, onClose }), root); });
  };
  await mount();
  await act(() => need(root.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]'), "fixture page").click());
  failAction(new Error("Lost fixture reply"));
  await send();
  const action = (text: string) => need([...root.querySelectorAll("button")].find(b => b.textContent === text), text);
  await vi.waitFor(() => action("Check Portal"));
  if (label === "Forget local check") {
    failAction(Object.assign(new Error("Fixture receipt absent"), { status: 404 }));
    await click("Check Portal");
    await click("Forget this check…");
  }
  const old = action(label), close = action("Close");
  const saved = [...stored], reads = request.mock.calls.length;
  const localWrites = compareExchange.mock.calls.length + compareMany.mock.calls.length;
  expect(saved).toHaveLength(1);
  expect(posts()).toHaveLength(1);

  // The parent has accepted Close, but the old footer and confirmation still exist for this turn.
  await act(async () => { close.click(); old.click(); await new Promise(resolve => setTimeout(resolve, 0)); });
  expect(request.mock.calls).toHaveLength(reads);
  expect(compareExchange.mock.calls.length + compareMany.mock.calls.length).toBe(localWrites);
  expect([...stored]).toEqual(saved);
  expect(onClose).toHaveBeenCalledTimes(1);

  await mount();
  await vi.waitFor(() => action("Check Portal"));
  expect([...stored]).toEqual(saved);
  if (label === "Forget local check") {
    failAction(Object.assign(new Error("Fixture receipt absent again"), { status: 404 }));
    await click("Check Portal");
    await click("Forget this check…");
    await click("Forget local check");
    await vi.waitFor(() => expect(stored.size).toBe(0));
    expect(onClose).toHaveBeenCalledTimes(2);
  }
  expect(posts()).toHaveLength(1);
});

it("does not post if the app closes before the reservation returns", async () => {
  versioned = true;
  await openDialog();
  const exchange = compareExchange.getMockImplementation();
  if (!exchange) throw new Error("missing exchange fixture");
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  compareExchange.mockImplementationOnce(async (...args) => {
    const won = await exchange(...args);
    await held;
    return won;
  });
  await send(false);
  await vi.waitFor(() => expect(stored.size).toBe(1));
  await act(async () => { render(null, root); });
  release();
  await vi.waitFor(() => expect(stored.size).toBe(0));
  expect(posts()).toHaveLength(0);
});

async function openRevision() {
  versioned = true;
  revisionFixture = true;
  await act(async () => { render(null, root); });
  await act(async () => { render(h(PacketDialog, { revisionLink, excerptOf: () => excerpt, onClose: () => {} }), root); });
}

it("does not downgrade a reviewed revision to a standalone packet", async () => {
  await openRevision();
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  versioned = false;
  await send();
  expect(posts()).toHaveLength(0);
  expect(stored.size).toBe(0);
  expect(document.body.textContent).toContain("This destination cannot accept packet revisions");
  expect([...document.querySelectorAll("button")].find(b => b.textContent === "Send revised packet")?.disabled).toBe(true);
  versioned = true;
  await click("Check Portal again");
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  await send();
  await vi.waitFor(() => expect(posts()).toHaveLength(1));
  expect(posts()[0]?.[2]).toBe(`/projects/p-1/research-packets/${revisionLink.packetId}`);
});

it("opens the author’s exact saved base, carries its captured evidence, and sends one intentional revision", async () => {
  await openRevision();
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  expect(document.body.textContent).toContain("Based on revision 2");
  expect(posts()).toHaveLength(0);
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Note for Original pricing"]');
  expect(input?.value).toBe("Original note");
  if (input) await act(async () => { input.value = "Reviewed update"; input.dispatchEvent(new Event("input", { bubbles: true })); });
  const tab = [...document.querySelectorAll<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]')][1];
  await act(async () => { tab?.click(); });
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("This is revision 3."));
  expect(posts()).toHaveLength(1);
  expect(posts()[0]?.[2]).toBe(`/projects/p-1/research-packets/${revisionLink.packetId}`);
  expect(posts()[0]?.[3]).toMatchObject({ baseRevision: 2, title: "Original packet",
    entries: [{ ...originalPage, note: "Reviewed update" }, { title: "Fixture A", excerpt: "Current article text" }] });
});

it("keeps a competing revision’s draft visible after the Portal refuses a stale base", async () => {
  await openRevision();
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  failAction(Object.assign(new Error("Newer version"), { status: 409, detail: { code: "stale_packet_revision" } }));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Your draft is still here"));
  expect(preview()?.textContent).toContain("Original exact quote");
  expect([...document.querySelectorAll("button")].find((b) => b.textContent === "Send revised packet")?.disabled).toBe(true);
  expect(stored.size).toBe(0);
  expect(posts()).toHaveLength(1);
});

it("copies only the reviewed notes and their page references after a newer revision wins", async () => {
  await openRevision();
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  const note = document.querySelector<HTMLInputElement>('input[aria-label="Note for Original pricing"]');
  if (!note) throw new Error("no note input");
  await act(async () => { note.value = "  Keep this review detail  "; note.dispatchEvent(new Event("input", { bubbles: true })); });
  failAction(Object.assign(new Error("Newer version"), { status: 409, detail: { code: "stale_packet_revision" } }));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Your draft is still here"));
  expect(copyText).not.toHaveBeenCalled();
  copyText.mockResolvedValueOnce(false);
  await click("Copy draft notes");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Your notes are still visible"));
  expect(preview()?.textContent).toContain("Keep this review detail");
  await click("Copy draft notes");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft notes copied"));
  const reviewed = "Original pricing\nhttps://old.example/pricing\nKeep this review detail";
  expect(copyText.mock.calls).toEqual([[reviewed], [reviewed]]);
  const copy = need([...document.querySelectorAll("button")].find(b => b.textContent === "Copy draft notes"), "copy notes");
  await act(async () => {
    note.value = "Keep the newest note";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    copy.click();
  });
  expect(copyText).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).not.toContain("Draft notes copied");
  await click("Copy draft notes");
  expect(copyText).toHaveBeenLastCalledWith("Original pricing\nhttps://old.example/pricing\nKeep the newest note");

  expect(posts()).toHaveLength(1);
  expect(stored.size).toBe(0);
  expect([...document.querySelectorAll("button")].find((b) => b.textContent === "Send revised packet")?.disabled).toBe(true);
});

it("does not offer to revise an old or someone else’s packet", async () => {
  fixtureLatest = 3;
  await openRevision();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Review the latest copy"));
  expect(preview()).toBeNull();
  fixtureLatest = 2;
  fixtureAuthor = "another-user";
  await openRevision();
  await vi.waitFor(() => expect(document.body.textContent).toContain("could not confirm that this is your saved packet revision"));
  expect(preview()).toBeNull();
  expect(posts()).toHaveLength(0);
});

const loopback = (base: string | undefined) => {
  const u = new URL(base ?? "");
  if (u.protocol !== "http:" || u.hostname !== "127.0.0.1" || !u.port) throw new Error("Expected disposable loopback Portal.");
  return u;
};
const callFixturePortal = (upstream: URL, token: string, method: string, path: string, body?: unknown) => new Promise<PortalReply>((resolve, reject) => {
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const req = httpRequest(upstream.origin + upstream.pathname.replace(/\/$/, "") + path, { method, headers: {
    authorization: `Bearer ${token}`, ...(payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {}),
  } }, res => {
    let bytes = "";
    res.setEncoding("utf8"); res.on("data", chunk => { bytes += chunk; });
    res.on("end", () => {
      try {
        const response = JSON.parse(bytes);
        (res.statusCode ?? 500) < 400 ? resolve(response) : reject(Object.assign(new Error(response?.error?.message ?? "Portal refused"), { status: res.statusCode }));
      } catch (e) { reject(e); }
    });
  });
  req.on("error", reject); req.setTimeout(2000, () => req.destroy(new Error("Loopback Portal timed out"))); req.end(payload);
});

if (process.env.MINI_P89_BROWSER_PROJECT) it("re-reviews an open Browser packet when a real Portal gains revision support", async () => {
  const older = loopback(process.env.MINI_P89_OLDER_PORTAL);
  const current = loopback(process.env.MINI_P44_PORTAL);
  const { MINI_P44_FACILITATOR: author, MINI_P44_REVIEWER: teammate, MINI_P89_BROWSER_PROJECT: project } = process.env;
  if (!author || !teammate || !project) throw new Error("Missing fixture identity.");
  let upstream = older;
  let snapshot = "";
  const ordinaryFixture = request.getMockImplementation();
  request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe(initialContext.account);
    const response = await callFixturePortal(upstream, author, method, path, body);
    if (method === "POST") snapshot = response.receipt.snapshotId;
    return response;
  });
  request.mockClear();
  try {
    await openDialog();
    await vi.waitFor(() => expect(preview()?.textContent).toContain("standalone copy"));
    upstream = current;
    await send();
    await vi.waitFor(() => expect(preview()?.textContent).toContain("This starts a new packet"));
    expect(posts()).toHaveLength(0);
    expect(stored.size).toBe(0);
    expect(preview()?.textContent).toContain("Current article text");
    await send();
    await vi.waitFor(() => expect(document.body.textContent).toContain("This is revision 1."));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[2]).toContain(`/projects/${project}/research-packets/`);
    const received = await callFixturePortal(current, teammate, "GET", `/snapshots/${snapshot}`);
    expect(JSON.parse(received.content)).toMatchObject({ revision: 1, entries: [{ excerpt: "Current article text" }] });
  } finally { if (ordinaryFixture) request.mockImplementation(ordinaryFixture); }
});

if (process.env.MINI_P89_BROWSER_PROJECT) it("keeps a delayed real Portal capability check inside the account that started it", async () => {
  const older = loopback(process.env.MINI_P89_OLDER_PORTAL);
  const current = loopback(process.env.MINI_P44_PORTAL);
  const { MINI_P44_FACILITATOR: author, MINI_P44_REVIEWER: reviewer, MINI_P89_BROWSER_PROJECT: project } = process.env;
  if (!author || !reviewer || author === reviewer || !project) throw new Error("Expected two distinct fixture identities.");

  const ordinaryFixture = request.getMockImplementation();
  const legacyContext: TestContext = { account: "legacy-profile", workspace: "legacy-workspace" };
  const changeAccount = (context: TestContext) => act(async () => {
    client.context = context;
    for (const subscriber of subscribers) subscriber(context);
  });
  const note = async (value: string) => {
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]');
    expect(input).toBeDefined();
    await act(async () => { need(input, "input").value = value; need(input, "input").dispatchEvent(new Event("input", { bubbles: true })); });
  };
  let delayCurrent = false;
  let entered!: () => void;
  const checkingCurrent = new Promise<void>(resolve => { entered = resolve; });
  let release!: () => void;
  const waitForSwitch = new Promise<void>(resolve => { release = resolve; });
  let lateCheckFinished = false;
  let legacySnapshot = "";
  request.mockImplementation(async (account, method, path, body) => {
    const isLegacy = account === legacyContext.account;
    expect(account).toBe(isLegacy ? legacyContext.account : initialContext.account);
    const reply = await callFixturePortal(isLegacy ? older : current, isLegacy ? reviewer : author, method, path, body);
    if (!isLegacy && method === "GET" && path === "/me" && delayCurrent) {
      delayCurrent = false;
      entered();
      await waitForSwitch;
      lateCheckFinished = true;
    }
    if (isLegacy && method === "POST") legacySnapshot = (reply as unknown as { snapshot: { id: string } }).snapshot.id;
    return reply;
  });
  request.mockClear();
  try {
    await openDialog();
    await vi.waitFor(() => expect(preview()?.textContent).toContain("This starts a new packet"));
    const authorNote = "Current account's saved private note";
    const legacyNote = "Older account's reviewed note";
    await note(authorNote);
    await click("Save draft on this device");
    await vi.waitFor(() => expect(document.body.textContent).toMatch(/saved on this device/i));

    delayCurrent = true;
    await send(false);
    await checkingCurrent;
    await changeAccount(legacyContext);
    await vi.waitFor(() => expect(document.body.textContent).toContain("Research · Fixture / Workshop"));
    expect(preview()).toBeNull();
    expect(document.body.textContent).not.toContain(authorNote);
    const page = document.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]');
    await act(async () => { page?.click(); });
    await note(legacyNote);
    expect(preview()?.textContent).toContain("standalone copy");

    await act(async () => { release(); });
    await vi.waitFor(() => expect(lateCheckFinished).toBe(true));
    expect(posts()).toHaveLength(0);
    expect(preview()?.textContent).toContain("standalone copy");
    expect(preview()?.textContent).toContain(legacyNote);
    expect(preview()?.textContent).not.toContain(authorNote);
    await send();
    await vi.waitFor(() => expect(legacySnapshot).not.toBe(""));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]).toEqual([legacyContext.account, "POST", expect.stringMatching(/\/orgs\/[^/]+\/snapshots$/),
      expect.objectContaining({ projectId: project })]);
    const saved = await callFixturePortal(older, author, "GET", `/snapshots/${legacySnapshot}`);
    expect(JSON.parse(saved.content)).toMatchObject({ entries: [{ note: legacyNote }] });
    expect(saved.content).not.toContain(authorNote);

    await changeAccount(initialContext);
    await click("Find saved draft");
    await click("Restore saved draft");
    await vi.waitFor(() => expect(preview()?.textContent ?? "").toContain(authorNote));
    expect(preview()?.textContent).not.toContain(legacyNote);
    expect(posts()).toHaveLength(1);
  } finally {
    release();
    if (ordinaryFixture) request.mockImplementation(ordinaryFixture);
  }
});

if (process.env.MINI_P97_BROWSER_PROJECT) it.each([
  { transition: "navigation to a different address", url: "https://fixture.invalid/b" },
  { transition: "a different excerpt at the same address", url: "https://fixture.invalid/a" },
])("P97 recipient sees only the packet picked after $transition during the Portal check", async ({ url }) => {
  const portal = loopback(process.env.MINI_P97_PORTAL);
  const { MINI_P97_AUTHOR: author, MINI_P97_RECIPIENT: recipient, MINI_P97_BROWSER_PROJECT: project } = process.env;
  if (!author || !recipient || author === recipient || !project) throw new Error("Expected separate fixture profiles.");

  const ordinaryFixture = request.getMockImplementation();
  const initialTabs = tabs.value;
  const group = () => document.querySelector('[aria-label="Pages to include"]');
  const setNote = async (label: string, value: string) => {
    const input = group()?.querySelector<HTMLInputElement>(`input[aria-label="Note for ${label}"]`);
    expect(input).toBeDefined();
    await act(async () => { need(input, "input").value = value; need(input, "input").dispatchEvent(new Event("input", { bubbles: true })); });
  };
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  let shouldHold = false;
  let waiting = false;
  let snapshot = "";
  request.mockImplementation(async (account, method, path, body) => {
    expect(account).toBe(initialContext.account);
    const response = await callFixturePortal(portal, author, method, path, body);
    if (method === "GET" && path === "/me" && shouldHold) {
      shouldHold = false;
      waiting = true;
      await gate;
    }
    if (method === "POST") snapshot = response.receipt.snapshotId;
    return response;
  });
  request.mockClear();
  try {
    await openDialog();
    await vi.waitFor(() => expect(preview()?.textContent).toContain("This starts a new packet"));
    await setNote("Fixture A", "Reviewed only for page A");
    expect(preview()?.textContent).toContain("Reviewed only for page A");

    shouldHold = true;
    await send();
    await vi.waitFor(() => expect(waiting).toBe(true));
    await act(async () => {
      excerpt = "Replacement article text";
      tabs.value = { tabs: [{ ...need(initialTabs.tabs[0], "initialTabs.tabs[0]"), title: "Fixture B", url }] };
    });
    await act(async () => release());
    await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("A source or workspace changed"));
    expect(posts()).toHaveLength(0);
    expect(stored.size).toBe(0);
    expect(document.querySelector('[aria-label="Selected pages that changed"]')?.textContent).toContain("Reviewed only for page A");

    await click("Remove Fixture A from packet");
    await act(async () => { group()?.querySelector<HTMLInputElement>('input[type="checkbox"]')?.click(); });
    await setNote("Fixture B", "Reviewed only for page B");
    expect(preview()?.textContent).toContain("Reviewed only for page B");
    await send();
    await vi.waitFor(() => expect(document.body.textContent).toContain("This is revision 1."));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[2]).toContain(`/projects/${project}/research-packets/`);
    expect(snapshot).not.toBe("");
    const received = await callFixturePortal(portal, recipient, "GET", `/snapshots/${snapshot}`);
    expect(JSON.parse(received.content)).toMatchObject({ revision: 1, entries: [
      { url, note: "Reviewed only for page B", excerpt: "Replacement article text" },
    ] });
    expect(received.content).not.toContain("Reviewed only for page A");
    expect(received.content).not.toContain("Current article text");
  } finally {
    release();
    if (ordinaryFixture) request.mockImplementation(ordinaryFixture);
    await act(async () => { tabs.value = initialTabs; });
  }
});

it("P111 sends the exact saved draft once and keeps it private until the lost receipt is confirmed", async () => {
  versioned = true;
  await openDialog();
  const field = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  const setNote = async (value: string) => { await act(async () => {
    const input = need(field("Note for Fixture A"), "field('Note for Fixture A')");
    input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
  }); };
  await setNote("Private rollback checklist");
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device. Nothing was sent."));
  expect(posts()).toHaveLength(0);
  const saved = JSON.stringify([...stored.values()]);
  expect(saved).toContain("Private rollback checklist");
  expect(saved).not.toContain("https://fixture.invalid/a");
  expect(saved).not.toContain("Current article text");
  await openDialog(false);
  expect(preview()).toBeNull();
  await click("Find saved draft");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Found a private draft"));
  await click("Restore saved draft");
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Private rollback checklist"));
  expect(preview()?.textContent).not.toContain("Current article text");
  expect(posts()).toHaveLength(0);
  failAction(new Error("Fixture lost the publication response"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  expect(posts()).toHaveLength(1);
  expect(need(need(posts()[0], "posts()[0]")[3], "need(posts()[0], 'posts()[0]')[3]").entries).toMatchObject([{ note: "Private rollback checklist" }]);
  expect(JSON.stringify(compareMany.mock.calls[0]?.[2].entries)).not.toContain("Private rollback checklist");
  expect([...stored.keys()].some(k => k.includes("packet.draft"))).toBe(true);
  await openDialog(false);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  expect(document.body.textContent).not.toContain("Private rollback checklist");
  fixtureUser = "other";
  await click("Check Portal");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Mini couldn’t check with Portal"));
  expect(request.mock.calls.filter(([, method, path]) => method === "GET" && path.includes("/submissions/"))).toHaveLength(0);
  fixtureUser = "me";
  failAction(Object.assign(new Error("Missing receipt"), { status: 404 }));
  await click("Check Portal");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Nothing was sent again."));
  expect(document.body.textContent).not.toContain("Forget this check");
  expect([...stored.keys()].some(k => k.includes("packet.draft"))).toBe(true);
  await click("Check Portal");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Packet sent"));
  await click("Done");
  await vi.waitFor(() => expect(stored.size).toBe(0));
  expect(posts()).toHaveLength(1);
});

it("retries packet send discovery without opening or sending the packet", async () => {
  versioned = true;
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const address = { projectId: scope.projectId, packetId: "reserved-fixture-packet", submissionId: "r1.portal-issued-identifier", baseRevision: 0 };
  const draft = await makePacketDraft(scope, "Private fixture packet", [{ url: "https://example.com/a", note: "Private draft" }]);
  expect(await replacePacketDraft(client.kv, scope, undefined, draft)).toBe(true);
  expect(await reservePacketDraftSend(client as unknown as Parameters<typeof reservePacketDraftSend>[0], scope, draft, address)).toBe(true);
  const callsBefore = request.mock.calls.length;
  discoveryError = new Error("Temporary identity read failure");
  await act(async () => render(h(PacketSendChecks, { onClose: undefined }), root));
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t load packet send checks."));
  expect(root.textContent).not.toContain("No saved packet send to check here.");
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent === "Retry packet send checks"), "retry missing");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Check packet send"));
  expect(request.mock.calls.slice(callsBefore).map(([, method, path]) => [method, path])).toEqual([["GET", "/me"], ["GET", "/me"]]);
  expect(await readPacketDraft(client.kv, scope)).toEqual(draft);
  expect(root.textContent).not.toContain("Private draft");
});

it.each([false, true])("hands keyboard focus to the recovered packet check unless the user moved it (%s)", async (movesFocus) => {
  versioned = true;
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const address = { projectId: scope.projectId, packetId: "reserved-fixture-packet", submissionId: "r1.portal-issued-identifier", baseRevision: 0 };
  const draft = await makePacketDraft(scope, "Private fixture packet", [{ url: "https://example.com/a" }]);
  expect(await replacePacketDraft(client.kv, scope, undefined, draft)).toBe(true);
  expect(await reservePacketDraftSend(client as unknown as Parameters<typeof reservePacketDraftSend>[0], scope, draft, address)).toBe(true);
  discoveryError = new Error("Temporary identity read failure");
  const other = document.createElement("button"); document.body.append(other);
  const currentRequest = need(request.getMockImplementation(), "request fixture");
  let finish!: () => void;
  const hold = new Promise<void>(resolve => { finish = resolve; });
  try {
    await act(async () => render(h(PacketSendChecks, { onClose: undefined }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t load packet send checks."));
    request.mockImplementation(async (...args) => { if (args[2] === "/me") await hold; return currentRequest(...args); });
    const retry = need([...root.querySelectorAll("button")].find(b => b.textContent === "Retry packet send checks"), "retry missing");
    const before = request.mock.calls.length;
    await act(() => { retry.focus(); retry.click(); });
    expect(root.textContent).toContain("Looking for a saved packet check");
    if (movesFocus) other.focus();
    await act(async () => { finish(); await hold; });
    const check = await vi.waitFor(() => need([...root.querySelectorAll("button")].find(b => b.textContent === "Check packet send"), "check missing"));
    expect(document.activeElement).toBe(movesFocus ? other : check);
    expect(request.mock.calls.slice(before).map(([, method, path]) => [method, path])).toEqual([["GET", "/me"]]);
  } finally { finish(); request.mockImplementation(currentRequest); other.remove(); }
});

it.each(["dialog", "pane"] as const)("keeps Check packet send focus and reports its pending exact read (%s)", async surface => {
  versioned = true;
  client.context = { ...initialContext, project: "p-1" };
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const address = { projectId: scope.projectId, packetId: "reserved-browser-packet", submissionId: "r1.portal-issued-identifier", baseRevision: 0 };
  const draft = await makePacketDraft(scope, "Private fixture title", [{ url: "https://fixture.invalid/a", note: "Private fixture note" }]);
  expect(await replacePacketDraft(client.kv, scope, undefined, draft)).toBe(true);
  expect(await reservePacketDraftSend(client as unknown as Parameters<typeof reservePacketDraftSend>[0], scope, draft, address)).toBe(true);
  await act(() => render(h(PacketSendChecks, { onClose: surface === "dialog" ? () => {} : undefined }), root));
  const action = () => need([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Check packet send"), "Check packet send");
  const check = await vi.waitFor(action);
  const readPath = '/projects/p-1/research-packets/' + address.packetId + '/submissions/' + address.submissionId;
  const reads = () => request.mock.calls.filter(([, method, path]) => method === "GET" && path === readPath);
  const status = () => [...root.querySelectorAll('[role="status"]')].map(node => node.textContent);
  let refuse!: (reason: Error) => void;
  const outcome = new Promise<unknown>((_resolve, reject) => { refuse = reject; });
  void outcome.catch(() => {});
  nextAction = () => outcome;
  try {
    await act(() => { check.focus(); check.click(); check.click(); });
    await vi.waitFor(() => expect(reads()).toHaveLength(1));
    expect(status()).toContain("Checking packet send…");
    expect(check.disabled).toBe(false);
    expect(check.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(check);
    await act(() => check.click());
    expect(reads()).toHaveLength(1);
    expect(posts()).toEqual([]);

    await act(async () => { refuse(Object.assign(new Error("Receipt absent in fixture"), { status: 404 })); await outcome.catch(() => {}); });
    await vi.waitFor(() => expect(root.textContent).toContain("The saved check is still here."));
    expect(status()).not.toContain("Checking packet send…");
    expect(check.hasAttribute("aria-disabled")).toBe(false);
    expect(check.disabled).toBe(false);
    expect(action()).toBe(check);
    expect(document.activeElement).toBe(check);
    expect(await readPacketDraft(client.kv, scope)).toEqual(draft);
    expect(reads()).toHaveLength(1);
    expect(posts()).toEqual([]);

    nextAction = () => ({ ...address, state: "published", receipt: { snapshotId: "confirmed-fixture", revision: 1, publishedAt: 2, readable: true } });
    await act(() => check.click());
    await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed packet revision 1."));
    await vi.waitFor(() => expect(document.activeElement?.textContent).toContain(surface === "dialog" ? "Close" : "Portal confirmed packet revision 1."));
    expect(root.textContent).not.toContain("Checking packet send…");
    expect(reads()).toHaveLength(2);
    expect(posts()).toEqual([]);
  } finally { refuse(new Error("Fixture ended")); }
});

it("P114 finds only the author's held packet without the composer and preserves newer private notes", async () => {
  versioned = true;
  await openDialog();
  const note = need(document.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "document.querySelector<HTMLInputElement>('input[ar");
  await act(async () => { note.value = "Original private notes"; note.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device."));
  failAction(new Error("Lost the committed reply"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const firstDraft = await readPacketDraft(client.kv, scope);
  const newer = await makePacketDraft(scope, "New private title", [{ url: "https://fixture.invalid/a", note: "Preserve my newer private notes" }]);
  expect(await replacePacketDraft(client.kv, scope, firstDraft, newer)).toBe(true);
  const open = async () => { await act(async () => render(null, root)); await act(async () => render(h(PacketSendChecks, { onClose: () => {} }), root)); };
  fixtureUser = "other";
  await open();
  await vi.waitFor(() => expect(document.body.textContent).toContain("No saved packet send to check here."));
  expect(document.body.textContent).not.toContain("Check packet send");
  fixtureUser = "me";
  await open();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  expect(document.body.textContent).not.toMatch(/Original private notes|Preserve my newer|New private title/);
  expect(request.mock.calls.filter(([, method, route]) => method === "GET" && route.includes("/submissions/"))).toHaveLength(0);
  failAction(Object.assign(new Error("Not recorded"), { status: 404 }));
  await click("Check packet send");
  await vi.waitFor(() => expect(document.body.textContent).toContain("The saved check is still here."));
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  [...document.querySelectorAll("button")].find(b => b.textContent === "Check packet send")?.focus();
  await click("Check packet send");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Portal confirmed packet revision 1."));
  await vi.waitFor(() => expect(document.activeElement?.textContent).toBe("Close"));
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  expect(posts()).toHaveLength(1);
  expect([...stored.keys()].some(k => k.includes("packet.pending"))).toBe(false);
});

it("P114 project check does not surface another project's send or apply a late receipt after switching", async () => {
  versioned = true;
  await openDialog();
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device."));
  failAction(new Error("Lost the committed reply"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  const setProject = (project: string) => act(async () => {
    client.context = { ...initialContext, org: "org-1", project };
    for (const subscriber of subscribers) subscriber(client.context);
  });
  const open = async (menu = false) => {
    await act(async () => render(null, root));
    await act(async () => render(h(PacketSendChecks, { onClose: menu ? () => {} : undefined }), root));
  };
  const receipts = () => request.mock.calls.filter(([, method, route]) => method === "GET" && route.includes("/submissions/"));
  await act(async () => render(null, root));
  await setProject("p-2");
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("No saved packet send to check here."));
  expect(receipts()).toHaveLength(0);
  await open(true);
  await vi.waitFor(() => expect(document.body.textContent).toContain("Check packet send"));
  expect(receipts()).toHaveLength(0);
  await setProject("p-1");
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("Check packet send"));
  let late!: (value: unknown) => void;
  nextAction = () => new Promise(resolve => { late = resolve; });
  await click("Check packet send");
  await vi.waitFor(() => expect(receipts()).toHaveLength(1));
  const sentPath = need(receipts()[0], "receipts()[0]")[2];
  await setProject("p-2");
  await act(async () => late({ packetId: sentPath.split("/")[4], receipt: { snapshotId: "saved-1", revision: 1, publishedAt: 1, readable: true } }));
  expect(root.textContent).not.toContain("Portal confirmed");
  await setProject("p-1");
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("Check packet send"));
  await click("Check packet send");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed packet revision 1."));
  expect(posts()).toHaveLength(1);
});

it("P111 does not attach a saved note to a page that changed", async () => {
  const original = tabs.value;
  try {
    const input = need(document.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "document.querySelector<HTMLInputElement>('input[ar");
    await act(async () => { input.value = "Only for the earlier page"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Save draft on this device");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device"));
    tabs.value = { tabs: [{ ...need(original.tabs[0], "original.tabs[0]"), url: "https://fixture.invalid/changed", title: "Changed page" }] };
    await openDialog(false);
    await click("Find saved draft");
    await vi.waitFor(() => expect(document.body.textContent).toContain("Found a private draft"));
    await click("Restore saved draft");
    await vi.waitFor(() => expect(document.body.textContent).toContain("The draft was not restored"));
    expect(preview()).toBeNull();
    await click("Copy saved notes");
    await vi.waitFor(() => expect(copyText).toHaveBeenCalledWith("Only for the earlier page", expect.any(Function)));
    expect(posts()).toHaveLength(0);
  } finally { tabs.value = original; }
});

it("requires finding the current saved packet draft again before copying its replacement notes", async () => {
  const binding = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const former = await makePacketDraft(binding, "Fixture packet", [{ url: "https://fixture.invalid/a", note: "Outdated draft note" }]);
  expect(await replacePacketDraft(client.kv, binding, undefined, former)).toBe(true);
  await click("Find saved draft");
  await vi.waitFor(() => expect(root.textContent).toContain("Found a private draft"));
  const replacement = await makePacketDraft(binding, "Fixture packet", [{ url: "https://fixture.invalid/a", note: "Replacement draft note" }]);
  expect(await replacePacketDraft(client.kv, binding, former, replacement)).toBe(true);
  const writes = compareExchange.mock.calls.length;

  await click("Copy saved notes");
  await vi.waitFor(() => expect(root.textContent).toContain("Find it again before copying its notes"));
  expect(copyText).not.toHaveBeenCalled();
  expect(compareExchange).toHaveBeenCalledTimes(writes);
  expect(posts()).toHaveLength(0);
  await click("Find saved draft");
  await vi.waitFor(() => expect(root.textContent).toContain("Found a private draft"));
  await click("Copy saved notes");
  await vi.waitFor(() => expect(copyText).toHaveBeenCalledOnce());
  expect(copyText.mock.calls[0]?.[0]).toBe("Replacement draft note");
  expect(await readPacketDraft(client.kv, binding)).toEqual(replacement);
  expect(posts()).toHaveLength(0);
});

it("P111 does not display a saved draft after the account alias is rebound to another user", async () => {
  const note = need(document.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "document.querySelector<HTMLInputElement>('input[ar");
  await act(async () => { note.value = "Only Alice may restore this"; note.dispatchEvent(new Event("input", { bubbles: true })); });
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device"));
  await openDialog(false);
  fixtureUser = "other";
  await click("Find saved draft");
  await vi.waitFor(() => expect(document.body.textContent).toContain("The Portal account changed."));
  expect(document.body.textContent).not.toContain("Only Alice may restore this");
  await openDialog(false);
  await click("Find saved draft");
  await vi.waitFor(() => expect(document.body.textContent).toContain("No private draft"));
  expect(stored.size).toBe(1);
  expect(posts()).toHaveLength(0);
});

it("P111 requires a new private save when the reviewed notes differ, and never falls back if the atomic host refuses", async () => {
  versioned = true;
  await openDialog();
  const note = async (value: string) => act(async () => {
    const field = need(document.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]'), "document.querySelector<HTMLInputElement>('input[ar");
    field.value = value;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await note("The saved note");
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device"));
  await note("The changed note");
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Your saved draft differs from this review."));
  expect(posts()).toHaveLength(0);
  expect(compareMany).not.toHaveBeenCalled();
  expect(JSON.stringify([...stored.values()])).toContain("The saved note");
  await click("Save draft on this device");
  await vi.waitFor(() => expect(JSON.stringify([...stored.values()])).toContain("The changed note"));
  compareMany.mockRejectedValueOnce(new Error("This host cannot hold a draft atomically"));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("This host cannot hold a draft atomically"));
  expect(posts()).toHaveLength(0);
  expect([...stored.keys()]).toHaveLength(1);
  expect(JSON.stringify([...stored.values()])).toContain("The changed note");
});

it("P111 never sends held private notes if the Portal account changes during reservation", async () => {
  versioned = true;
  await openDialog();
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device"));
  const original = need(compareMany.getMockImplementation(), "compareMany.getMockImplementation()");
  compareMany.mockImplementationOnce(async (...args) => {
    const result = await original(...args);
    fixtureUser = "other";
    return result;
  });
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("nothing was sent."));
  expect(posts()).toHaveLength(0);
  expect([...stored.keys()].filter(key => key.includes("packet.pending"))).toHaveLength(0);
  expect([...stored.keys()].some(key => key.includes("packet.draft"))).toBe(true);
});

it("P111 retains private notes and releases the send hold after a definite stale-revision refusal", async () => {
  await openRevision();
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  await click("Save draft on this device");
  await vi.waitFor(() => expect(document.body.textContent).toContain("Draft saved on this device"));
  failAction(Object.assign(new Error("Newer version"), { status: 409, detail: { code: "stale_packet_revision" } }));
  await send();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Your draft is still here."));
  expect(posts()).toHaveLength(1);
  expect([...stored.keys()].every(key => key.includes("packet.draft"))).toBe(true);
  expect(JSON.stringify([...stored.values()])).toContain("Original note");
  expect(document.body.textContent).not.toContain("Check packet send");
});

it.each(["dialog", "pane"] as const)("hands focused packet closure review to Keep and back (%s)", async (surface) => {
  versioned = closureSupported = true;
  client.context = { ...initialContext, project: "p-1" };
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const address = { projectId: scope.projectId, packetId: "reserved-browser-packet", submissionId: "r1.portal-issued-identifier", baseRevision: 0 };
  const draft = await makePacketDraft(scope, "Private fixture notes", [{ url: "https://fixture.invalid/a", note: "Fixture draft" }]);
  expect(await replacePacketDraft(client.kv, scope, undefined, draft)).toBe(true);
  expect(await reservePacketDraftSend(client as unknown as Parameters<typeof reservePacketDraftSend>[0], scope, draft, address)).toBe(true);
  const onClose = vi.fn();
  await act(() => render(h(PacketSendChecks, surface === "dialog" ? { onClose } : {}), root));
  const control = (label: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label), label);
  const review = await vi.waitFor(() => control("Review closing send"));
  const stable = control("Check packet send");
  const requests = request.mock.calls.slice();
  const bytes = JSON.stringify([...stored]);
  const writes = compareMany.mock.calls.length + compareExchange.mock.calls.length;

  // An unfocused click must not move focus away from another control.
  stable.focus();
  await act(() => review.click());
  expect(document.activeElement).toBe(stable);
  await act(() => control("Keep send check").click());
  expect(document.activeElement).toBe(stable);

  const opener = control("Review closing send");
  opener.focus();
  await act(() => { opener.click(); stable.focus(); });
  expect(document.activeElement).toBe(stable);
  await act(() => control("Keep send check").click());

  const focusedOpener = control("Review closing send");
  focusedOpener.focus();
  await act(() => focusedOpener.click());
  expect(document.activeElement).toBe(control("Keep send check"));
  expect(document.activeElement).not.toBe(control("Confirm closing send"));
  await act(() => control("Keep send check").click());
  expect(document.activeElement).toBe(control("Review closing send"));

  // Context replacement while the view is repainting must not carry focus to a stale review.
  const previousReview = control("Review closing send");
  await act(() => {
    previousReview.click();
    client.context = { ...initialContext, project: "p-2" };
    subscribers.forEach(handler => { handler(client.context); });
  });
  expect(root.textContent).toContain("Reopen packet send checks.");
  expect(root.textContent).not.toContain("Keep send check");
  expect(root.textContent).not.toContain("Confirm closing send");
  expect(document.activeElement).toBe(document.body);
  expect(request.mock.calls).toEqual(requests);
  expect(posts()).toHaveLength(0);
  expect(compareMany.mock.calls.length + compareExchange.mock.calls.length).toBe(writes);
  expect(JSON.stringify([...stored])).toBe(bytes);
  expect(onClose).not.toHaveBeenCalled();
});

it("P121 reviews closure, recovers a lost reply by reading, and keeps the newer private draft", async () => {
  versioned = closureSupported = true;
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  const address = { projectId: scope.projectId, packetId: "reserved-browser-packet", submissionId: "r1.portal-issued-identifier", baseRevision: 0 };
  const first = await makePacketDraft(scope, "Private original notes", [{ url: "https://example.com/a", note: "Original draft" }]);
  const newer = await makePacketDraft(scope, "Private newer notes", [{ url: "https://example.com/a", note: "Newer draft" }]);
  expect(await replacePacketDraft(client.kv, scope, undefined, first)).toBe(true);
  expect(await reservePacketDraftSend(client as unknown as Parameters<typeof reservePacketDraftSend>[0], scope, first, address)).toBe(true);
  expect(await replacePacketDraft(client.kv, scope, first, newer)).toBe(true);
  const openCheck = async () => {
    await act(async () => render(null, root));
    await act(async () => render(h(PacketSendChecks, { onClose: () => {} }), root));
  };

  closureSupported = false;
  await openCheck();
  await vi.waitFor(() => expect(root.textContent).toContain("Check packet send"));
  expect(root.textContent).not.toContain("Review closing send");
  closureSupported = true;
  await openCheck();
  await click("Review closing send");
  expect(root.textContent).toContain("An already published packet stays shared.");
  expect(posts()).toHaveLength(0);
  const keep = need([...root.querySelectorAll("button")].find(button => button.textContent === "Keep send check"), "keep packet check");
  const previous = need([...root.querySelectorAll("button")].find(button => button.textContent === "Confirm closing send"), "close confirmation");
  await act(async () => { keep.click(); previous.click(); });
  expect(posts()).toHaveLength(0);
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  await click("Review closing send");
  const control = (name: string) => need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name), name);
  await act(async () => {
    control("Close").click();
    control("Confirm closing send").click();
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(posts()).toHaveLength(0);
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  await openCheck();
  await click("Review closing send");
  failAction(new Error("Portal closed the send but its reply was lost."));
  control("Confirm closing send").focus();
  await click("Confirm closing send");
  await vi.waitFor(() => expect(root.textContent).toContain("Check the saved send before trying to close it again."));
  expect(document.activeElement).toBe(control("Check packet send"));
  expect(root.textContent).not.toContain("Review closing send");
  expect(posts()).toEqual([["fixture", "POST", `/projects/p-1/research-packets/${address.packetId}/submissions/${address.submissionId}/close`, { baseRevision: 0 }]]);
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  await openCheck();
  nextAction = () => ({ ...address, projectId: "elsewhere", state: "closed_without_publication", closedAt: 40 });
  await click("Check packet send");
  await vi.waitFor(() => expect(root.textContent).toContain("Mini couldn’t check this packet."));
  expect([...stored.keys()].some(k => k.includes("packet.pending"))).toBe(true);
  nextAction = () => ({ ...address, state: "closed_without_publication", closedAt: 40 });
  await click("Check packet send");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal closed this send without publishing it."));
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  expect(posts()).toHaveLength(1);
  expect([...stored.keys()].some(k => k.includes("packet.pending"))).toBe(false);
  expect(root.textContent).not.toContain("Newer draft");
});

it("P121 reopens a lost preparation, checks with GET, and sends only after an explicit fresh review", async () => {
  versioned = closureSupported = prepareSupported = true;
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  // The saved draft accepts eligible public page addresses only.
  tabs.value = { tabs: [{ id: "one", title: "Fixture A", url: "https://example.com/a", private: false }] };
  await openDialog();
  await click("Save draft on this device");
  await vi.waitFor(() => expect(root.textContent).toContain("Draft saved on this device."));
  failAction(new Error("Portal saved the reservation but its reply was lost."));
  await click("Prepare saved packet");
  await vi.waitFor(() => expect(root.textContent).toContain("Check the preparation before sending."));
  const marker = need((await readDraftPreparation(client.kv, scope)), "(await readDraftPreparation(client.kv, scope))");
  expect(marker.request.projectId).toBe("p-1");
  const path = `/projects/p-1/research-packets/${marker.request.packetId}`;
  expect(posts()).toEqual([["fixture", "POST", `${path}/reservations`, { baseRevision: 0, prepareKey: marker.request.prepareKey }]]);
  expect([...stored.keys()].some(k => k.endsWith("packet.pending.fixture"))).toBe(false);
  // SQLite/serde can return object keys in a different order. The binding is by value, not insertion order.
  const rawKey = need([...stored.keys()].find(key => key.endsWith(".preparation")), "[...stored.keys()].find(key => key.endsWith('.prep");
  stored.set(rawKey, JSON.parse(JSON.stringify(stored.get(rawKey), (_key, value) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value)));
  await openDialog(false);
  await vi.waitFor(() => expect(root.textContent).toContain("A saved preparation needs a check."));
  expect(posts()).toHaveLength(1);
  nextAction = () => ({ ...marker.request, submissionId: "r1.exact-managed-receipt", expiresAt: 900 });
  await click("Check preparation");
  await vi.waitFor(() => expect(root.textContent).toContain("Preparation confirmed."));
  expect(request.mock.calls.filter(([, method, route]) => method === "GET" && route.includes("/reservations/")))
    .toEqual([["fixture", "GET", `${path}/reservations/${marker.request.prepareKey}`]]);
  expect(posts()).toHaveLength(1);
  await click("Find saved draft");
  await click("Restore saved draft");
  await click("Send reviewed packet");
  await vi.waitFor(() => expect(root.textContent).toContain("Packet sent"));
  expect(posts()).toHaveLength(2);
  expect(posts()[1]?.[2]).toBe(path);
  expect(posts()[1]?.[3]).toMatchObject({ submissionId: "r1.exact-managed-receipt" });
  expect(await readDraftPreparation(client.kv, scope)).toBeUndefined();
});

it("P121 never publishes newer notes with an older preparation and can discard only that preparation", async () => {
  versioned = closureSupported = prepareSupported = true;
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  tabs.value = { tabs: [{ id: "one", title: "Fixture A", url: "https://example.com/a", private: false }] };
  await openDialog();
  await click("Save draft on this device");
  failAction(new Error("Portal reservation reply was lost"));
  await click("Prepare saved packet");
  await vi.waitFor(() => expect(root.textContent).toContain("Check the preparation before sending."));
  const marker = need((await readDraftPreparation(client.kv, scope)), "(await readDraftPreparation(client.kv, scope))");
  const previous = await readPacketDraft(client.kv, scope);
  const updated = await makePacketDraft(scope, "New private title", [{ url: "https://example.com/a", note: "Newer private note" }]);
  expect(await replacePacketDraft(client.kv, scope, previous, updated)).toBe(true);
  await openDialog(false);
  nextAction = () => ({ ...marker.request, submissionId: "r1.exact-managed-receipt", expiresAt: 900 });
  await click("Check preparation");
  await click("Find saved draft");
  await click("Restore saved draft");
  await click("Send reviewed packet");
  await vi.waitFor(() => expect(root.textContent).toContain("The preparation or saved draft changed."));
  expect(posts()).toHaveLength(1);
  expect(await readDraftPreparation(client.kv, scope)).toEqual(marker);
  await click("Review discarding preparation");
  const old = need([...root.querySelectorAll("button")].find(button => button.textContent === "Discard preparation only"), "old discard");
  const keep = [...root.querySelectorAll("button")].find(button => button.textContent === "Keep preparation");
  const calls = request.mock.calls.length;
  await act(async () => { keep?.click(); old.click(); });
  expect(request.mock.calls).toHaveLength(calls);
  expect(await readDraftPreparation(client.kv, scope)).toEqual(marker);
  expect(await readPacketDraft(client.kv, scope)).toEqual(updated);
  await click("Review discarding preparation");
  await click("Discard preparation only");
  expect(await readDraftPreparation(client.kv, scope)).toBeUndefined();
  expect(await readPacketDraft(client.kv, scope)).toEqual(updated);
  expect(posts()).toHaveLength(1);
});

if (process.env.MINI_P121_COMPOSER_PHASE) it("uses the installed Browser composer for the real preparation boundary", async () => {
  const phase = process.env.MINI_P121_COMPOSER_PHASE;
  const host = loopback(process.env.MINI_P121_HOST);
  const { MINI_P121_TOKEN: token, MINI_P121_ACCOUNT: account, MINI_P121_WORKSPACE: workspace,
    MINI_P121_ORG: org, MINI_P121_PROJECT: project } = process.env;
  if (!token || !account || !workspace || !org || !project || !["prepare", "check_preparation", "recover", "restore_missing", "drop_publication", "restore_publication"].includes(phase ?? "")) {
    throw new Error("Missing disposable installed Browser context.");
  }
  client.context = { account, workspace, org, project };
  const initialGet = client.kv.get;
  const initialSend = need(request.getMockImplementation(), "request.getMockImplementation()");
  const initialExchange = need(compareExchange.getMockImplementation(), "compareExchange.getMockImplementation()");
  const initialMany = need(compareMany.getMockImplementation(), "compareMany.getMockImplementation()");
  const call = (method: string, path: string, body?: unknown) => callFixturePortal(host, token, method, path, body);
  const cap = (operation: string, body: unknown) => call("POST", `/api/v1/cap/storage.kv/${operation}`, body);
  const writes: string[] = [], exactReads: string[] = [], sendReads: string[] = [];
  let dropped = false;
  let missingAfterRestore = false;
  request.mockImplementation(async (boundAccount, method, path, body) => {
    expect(boundAccount).toBe(account);
    if (method === "POST") writes.push(path);
    if (method === "GET" && path.includes("/reservations/")) exactReads.push(path);
    if (method === "GET" && path.includes("/submissions/")) sendReads.push(path);
    const result = await call(method, `/api/v1/portal/${encodeURIComponent(account)}${path}`, body).catch(error => {
      if (method === "GET" && ((phase === "restore_missing" && path.includes("/reservations/"))
        || (phase === "restore_publication" && path.includes("/submissions/")))) {
        missingAfterRestore = error.status === 404;
      }
      throw error;
    });
    if (phase === "prepare" && method === "POST" && path.endsWith("/reservations") && !dropped) {
      dropped = true;
      throw new Error("The fixture withheld a committed preparation response.");
    }
    if (phase === "drop_publication" && method === "POST" && /\/research-packets\/[^/]+$/.test(path)) {
      dropped = true;
      throw new Error("The fixture withheld a committed publication response.");
    }
    return result;
  });
  client.kv.get = async <T,>(key: string, expectedWorkspace: string = workspace) => {
    const value = await cap("getGuarded", { key, expectedWorkspace }) as unknown as { value?: T | null };
    return value.value ?? undefined;
  };
  const guarded = (value: unknown) => value === undefined ? { present: false } : { present: true, value };
  compareExchange.mockImplementation(async (key, expected, replacement, expectedWorkspace) => {
    const response = await cap("compareExchange", { key, expected: guarded(expected), replacement: guarded(replacement), expectedWorkspace });
    return (response as unknown as { swapped: boolean }).swapped;
  });
  compareMany.mockImplementation(async (capability, operation, batch) => {
    expect([capability, operation]).toEqual(["storage.kv", "compareExchangeMany"]);
    return await cap(operation, batch) as unknown as { swapped: boolean };
  });
  const priorTabs = tabs.value;
  tabs.value = { tabs: [{ id: "one", title: "Fixture A", url: "https://example.com/a", private: false }] };
  try {
    if (phase === "prepare") {
      await openDialog();
      await click("Save draft on this device");
      await click("Prepare saved packet");
      await vi.waitFor(() => expect(root.textContent).toContain("Check the preparation before sending."));
      expect(dropped).toBe(true);
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatch(/\/reservations$/);
      expect(exactReads).toHaveLength(0);
    } else if (phase === "check_preparation") {
      const me = await call("GET", `/api/v1/portal/${encodeURIComponent(account)}/me`) as unknown as { user: { id: string } };
      const saved = need(await readDraftPreparation(client.kv, { account, workspace, author: me.user.id }), "original preparation");
      const { scope, request: original } = saved;
      const draft = await readPacketDraft(client.kv, scope);
      await act(async () => render(null, root));
      await act(async () => render(h(PacketSendChecks, { onClose: undefined }), root));
      await vi.waitFor(() => expect(root.textContent).toContain("A saved packet preparation needs a check"));
      expect(root.textContent).not.toMatch(/Newer rendered composer draft|This exact newer note/);
      expect(exactReads).toEqual([]);
      await click("Check preparation");
      await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed the preparation. Nothing was sent."));
      expect(exactReads).toEqual([`/projects/${encodeURIComponent(project)}/research-packets/${encodeURIComponent(original.packetId)}/reservations/${encodeURIComponent(original.prepareKey)}`]);
      expect(writes).toEqual([]);
      expect(sendReads).toEqual([]);
      expect(await readDraftPreparation(client.kv, scope)).toEqual(saved);
      expect(await readPacketDraft(client.kv, scope)).toEqual(draft);
    } else if (phase === "restore_publication") {
      const { readPacketSend } = await import("../packetSendJournal");
      const held = await readPacketSend(client.kv, { account, workspace });
      if (!held) throw new Error("The original publication check disappeared before reopen.");
      await openDialog(false);
      await vi.waitFor(() => expect([...root.querySelectorAll("button")].find(b => b.textContent === "Check packet send")?.disabled).toBe(false));
      expect(sendReads).toEqual([]);
      expect(writes).toEqual([]);
      expect(root.textContent).not.toContain("This exact newer note");
      await click("Check packet send");
      await vi.waitFor(() => expect(root.textContent).toContain("The saved check is still here. Nothing was sent again."));
      expect(missingAfterRestore).toBe(true);
      expect(writes).toEqual([]);
      expect(exactReads).toEqual([]);
      expect(sendReads).toEqual([`/projects/${encodeURIComponent(project)}/research-packets/${encodeURIComponent(held.packetId)}/submissions/${encodeURIComponent(held.submissionId)}`]);
      expect(await readPacketSend(client.kv, { account, workspace })).toEqual(held);
      expect(root.textContent).not.toContain("Portal confirmed packet revision");
    } else {
      await openDialog(false);
      await vi.waitFor(() => expect(root.textContent).toContain("A saved preparation needs a check."));
      expect(writes).toHaveLength(0);
      await click("Check preparation");
      if (phase === "restore_missing") {
        await vi.waitFor(() => expect(root.textContent).toContain("Portal couldn't confirm this preparation."));
        expect(missingAfterRestore).toBe(true);
        const { readDraftPreparation } = await import("../packetDraftJournal");
        const me = await call("GET", `/api/v1/portal/${encodeURIComponent(account)}/me`) as unknown as { user: { id: string } };
        const saved = await readDraftPreparation(client.kv, { account, workspace, author: me.user.id });
        if (!saved) throw new Error("The original saved preparation disappeared after the check.");
        const exactPath = `/projects/${encodeURIComponent(project)}/research-packets/${encodeURIComponent(saved.request.packetId)}`;
        expect(exactReads).toEqual([`${exactPath}/reservations/${encodeURIComponent(saved.request.prepareKey)}`]);
        expect(writes).toEqual([]);
        expect(root.textContent).toContain("A saved preparation needs a check.");
        expect(root.textContent).not.toContain("Send reviewed packet");
        await click("Find saved draft");
        await click("Restore saved draft");
        await vi.waitFor(() => expect(root.querySelector<HTMLInputElement>('input[aria-label="Note for Fixture A"]')?.value)
          .toBe("This exact newer note needed a fresh review"));
        expect(writes).toEqual([]);
        return;
      }
      await vi.waitFor(() => expect(root.textContent).toContain("Preparation confirmed."));
      expect(exactReads).toHaveLength(1);
      expect(writes).toHaveLength(0);
      await click("Find saved draft");
      await click("Restore saved draft");
      await click("Send reviewed packet");
      if (phase === "drop_publication") {
        await vi.waitFor(() => expect([...root.querySelectorAll("button")].find(b => b.textContent === "Check packet send")?.disabled).toBe(false));
        expect(dropped).toBe(true);
        expect(sendReads).toEqual([]);
        expect(writes).toEqual([need(exactReads[0], "exactReads[0]").split("/reservations/")[0]]);
        return;
      }
      await vi.waitFor(() => expect(root.textContent).toContain("The preparation or saved draft changed."));
      expect(writes).toHaveLength(0);
      await click("Review discarding preparation");
      await click("Discard preparation only");
      await click("Prepare saved packet");
      await vi.waitFor(() => expect(root.textContent).toContain("Preparation confirmed."));
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatch(/\/reservations$/);
      await click("Send reviewed packet");
      await vi.waitFor(() => expect(root.textContent).toContain("Packet sent"));
      expect(writes).toHaveLength(2);
      expect(writes[1]).toBe(need(writes[0], "writes[0]").replace(/\/reservations$/, ""));
      await click("Done");
      await vi.waitFor(async () => {
        const { readPacketSend } = await import("../packetSendJournal");
        expect(await readPacketSend(client.kv, { account, workspace })).toBeUndefined();
      });
    }
  } finally {
    await act(async () => render(null, root));
    tabs.value = priorTabs; client.kv.get = initialGet;
    request.mockImplementation(initialSend);
    compareExchange.mockImplementation(initialExchange);
    compareMany.mockImplementation(initialMany);
  }
}, 15000);

function need<T>(v: T | null | undefined, what: string): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

it("P168 checks a lost preparation outside the composer without changing a newer draft or sending", async () => {
  versioned = closureSupported = prepareSupported = true;
  const scope = { ...initialContext, author: "me", projectId: "p-1", base: null };
  tabs.value = { tabs: [{ id: "one", title: "Fixture A", url: "https://example.com/a", private: false }] };
  await openDialog();
  await click("Save draft on this device");
  await vi.waitFor(() => expect(root.textContent).toContain("Draft saved on this device."));
  failAction(new Error("Lost the preparation reply"));
  await click("Prepare saved packet");
  await vi.waitFor(() => expect(root.textContent).toContain("Check the preparation before sending."));
  const marker = need(await readDraftPreparation(client.kv, scope), "saved preparation");
  const draft = await readPacketDraft(client.kv, scope);
  const newer = await makePacketDraft(scope, "New private title", [{ url: "https://example.com/a", note: "New private note" }]);
  expect(await replacePacketDraft(client.kv, scope, draft, newer)).toBe(true);
  const setProject = (project: string) => act(async () => {
    client.context = { ...initialContext, org: "org-1", project };
    for (const subscriber of subscribers) subscriber(client.context);
  });
  const open = async () => {
    await act(async () => render(null, root));
    await act(async () => render(h(PacketSendChecks, { onClose: undefined }), root));
  };
  const lookups = () => request.mock.calls.filter(([, method, route]) => method === "GET" && route.includes("/reservations/"));
  await setProject("p-2");
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("No saved packet send"));
  expect(root.textContent).not.toContain("Check preparation");
  await setProject("p-1");
  fixtureUser = "other";
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("No saved packet send"));
  expect(root.textContent).not.toContain("Check preparation");
  fixtureUser = "me";
  await open();
  await vi.waitFor(() => expect(root.textContent).toContain("Check preparation"));
  expect(lookups()).toHaveLength(0);
  expect(root.textContent).not.toMatch(/New private (title|note)/);
  const receipt = { ...marker.request, submissionId: "r1.exact-managed-receipt", expiresAt: 900 };
  let late!: (value: unknown) => void;
  nextAction = () => new Promise(resolve => { late = resolve; });
  const check = need([...root.querySelectorAll("button")].find(button => button.textContent === "Check preparation"), "preparation check");
  await act(() => { check.click(); check.click(); });
  await vi.waitFor(() => expect(lookups()).toHaveLength(1));
  try {
    expect([...root.querySelectorAll('[role="status"]')].map(status => status.textContent)).toContain("Checking preparation…");
    expect(check.disabled).toBe(true);
    expect(root.textContent).not.toContain("Portal confirmed");
  } finally {
    await setProject("p-2");
    await act(async () => late(receipt));
  }
  expect(root.textContent).not.toContain("Checking preparation…");
  expect(root.textContent).not.toContain("Portal confirmed");
  await setProject("p-1");
  await open();
  nextAction = () => ({ ...receipt, prepareKey: "some_other_prepare_key" });
  await click("Check preparation");
  await vi.waitFor(() => expect(root.textContent).toContain("couldn’t confirm this preparation"));
  expect(root.textContent).not.toContain("Checking preparation…");
  nextAction = () => receipt;
  await click("Check preparation");
  await vi.waitFor(() => expect(root.textContent).toContain("Portal confirmed the preparation. Nothing was sent."));
  expect(root.textContent).not.toContain("Checking preparation…");
  expect(lookups()).toEqual(Array(3).fill(["fixture", "GET", `/projects/p-1/research-packets/${marker.request.packetId}/reservations/${marker.request.prepareKey}`]));
  expect(posts()).toHaveLength(1);
  expect(await readPacketDraft(client.kv, scope)).toEqual(newer);
  expect(await readDraftPreparation(client.kv, scope)).toEqual(marker);
});

it("retries the private packet send marker in the composer without sending", async () => {
  const read = vi.spyOn(client.kv, "get").mockRejectedValueOnce(new Error("Synthetic send marker unavailable"));
  try {
    await openDialog(false);
    await vi.waitFor(() => expect(document.body.textContent).toContain("couldn't read the previous packet check"));
    const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry previous packet check"), "previous check retry");
    const firstKey = read.mock.calls[0]?.[0];
    expect(firstKey).toBeTruthy();
    const before = request.mock.calls.length;
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(document.body.textContent).not.toContain("couldn't read the previous packet check"));
    expect(read.mock.calls.filter(([key]) => key === firstKey)).toHaveLength(2);
    expect(request.mock.calls).toHaveLength(before);
    expect(posts()).toHaveLength(0);
    expect(stored.size).toBe(0);
  } finally { read.mockRestore(); }
});

it("retries a failed private preparation check without dropping the Browser packet draft", async () => {
  const get = client.kv.get.bind(client.kv);
  let fail = true;
  const read = vi.spyOn(client.kv, "get").mockImplementation(async (key, workspace) => {
    if (fail && key.endsWith(".preparation")) { fail = false; throw new Error("Synthetic preparation check unavailable"); }
    return get(key, workspace);
  });
  try {
    await openDialog();
    await vi.waitFor(() => expect(root.textContent).toContain("couldn't verify a previous packet preparation"));
    const label = need([...root.querySelectorAll("label")].find(label => label.textContent?.trim() === "Title"), "packet title label");
    const title = need(document.getElementById(label.htmlFor) as HTMLInputElement | null, "packet title");
    await act(() => { title.value = "Kept fixture draft"; title.dispatchEvent(new Event("input", { bubbles: true })); });
    const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry previous preparation check"), "preparation retry");
    const before = request.mock.calls.length;
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).not.toContain("couldn't verify a previous packet preparation"));
    expect(title.value).toBe("Kept fixture draft");
    expect(read.mock.calls.filter(([key]) => key.endsWith(".preparation"))).toHaveLength(3);
    expect(request.mock.calls).toHaveLength(before);
    expect(posts()).toHaveLength(0);
    expect(stored.size).toBe(0);
  } finally { read.mockRestore(); }
});

it("retries the exact Browser packet revision without starting a new share", async () => {
  failAction(Object.assign(new Error("Synthetic revision read unavailable"), { status: 503 }));
  await openRevision();
  await vi.waitFor(() => expect(root.textContent).toContain("Synthetic revision read unavailable"));
  expect(preview()?.textContent ?? "").not.toContain("Original exact quote");
  const before = request.mock.calls.length;
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry loading this revision"), "revision Retry");
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
  expect(request.mock.calls.slice(before).map(([,method,path]) => [method,path])).toEqual([
    ["GET", "/me"], ["GET", "/snapshots/saved-revision-2"], ["GET", `/projects/p-1/research-packets/${revisionLink.packetId}`],
  ]);
  expect(posts()).toHaveLength(0);
  expect(stored.size).toBe(0);
});

it.each(["confirms", "cannot confirm"] as const)("announces the exact Browser packet revision Retry until Portal %s it", async (outcome) => {
  failAction(Object.assign(new Error("Previous revision read unavailable"), { status: 503 }));
  await openRevision();
  await vi.waitFor(() => expect(root.textContent).toContain("Previous revision read unavailable"));
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry loading this revision"), "revision Retry");
  const before = request.mock.calls.length;
  let finish!: (reply: unknown) => void;
  let fail!: (error: Error) => void;
  const held = new Promise<unknown>((resolve, reject) => { finish = resolve; fail = reject; });
  nextAction = () => held;
  try {
    retry.focus();
    await act(async () => { retry.click(); retry.click(); });
    expect([...root.querySelectorAll('[role="status"]')].some(p => p.textContent?.includes("Checking the packet you opened in Portal"))).toBe(true);
    expect(root.textContent).not.toContain("Previous revision read unavailable");
    expect(retry.getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement === retry).toBe(true);
    const expectedReads = [
      ["fixture", "GET", "/me"], ["fixture", "GET", "/snapshots/saved-revision-2"],
      ["fixture", "GET", `/projects/p-1/research-packets/${revisionLink.packetId}`],
    ];
    const calls = () => request.mock.calls.slice(before).map(([account, method, path]) => [account, method, path]);
    expect(calls()).toEqual(expectedReads);
    if (outcome === "confirms") {
      await act(async () => {
        finish({
          snapshot: { id: revisionLink.snapshotId, projectId: "p-1", createdBy: { id: fixtureAuthor }, packetLineage: { packetId: revisionLink.packetId, revision: 2 } },
          content: JSON.stringify({ type: "research-packet", version: 1, title: "Original packet", revision: 2, entries: [originalPage] }),
        });
      });
      await vi.waitFor(() => expect(preview()?.textContent).toContain("Original exact quote"));
      expect(calls()).toEqual(expectedReads);
    } else {
      await act(async () => { fail(Object.assign(new Error("Current revision read unavailable"), { status: 503 })); });
      await vi.waitFor(() => expect(root.textContent).toContain("Current revision read unavailable"));
      expect(calls()).toEqual(expectedReads);
      expect(retry.getAttribute("aria-disabled")).toBeNull();
      expect(document.activeElement === retry).toBe(true);
    }
    expect(root.textContent).not.toContain("Checking the packet you opened in Portal");
    expect(posts()).toEqual([]);
    expect(stored.size).toBe(0);
  } finally { finish({}); }
});

it("reloads Portal projects without closing the Browser packet or dropping a picked page", async () => {
  discoveryError = new Error("Synthetic destination lookup timed out");
  await openDialog();
  await vi.waitFor(() => expect(document.body.textContent).toContain("Synthetic destination lookup timed out"));
  expect(document.body.textContent).not.toContain("You are not in any Portal project yet.");
  const retry = need([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry loading projects"), "Portal projects retry");
  const before = request.mock.calls.length;
  expect(document.querySelector<HTMLInputElement>('[aria-label="Pages to include"] input[type="checkbox"]')?.checked).toBe(true);
  await act(() => { retry.click(); retry.click(); });
  await vi.waitFor(() => expect(preview()?.textContent).toContain("Current article text"));
  expect(document.body.textContent).not.toContain("Synthetic destination lookup timed out");
  expect(request.mock.calls.slice(before).map(([account, method, path]) => [account, method, path])).toEqual([["fixture", "GET", "/me"]]);
  expect(posts()).toEqual([]);
  expect(stored.size).toBe(0);
});

it.each(["same address", "different project", "different submission", "no send"] as const)(
  "keeps the composer recovery bound to the send it opened (%s)", async outcome => {
    versioned = closureSupported = true;
    const firstScope = { ...initialContext, author: "me", projectId: "p-1", base: null };
    const first = { projectId: firstScope.projectId, packetId: "reserved-first-fixture-packet", submissionId: "r1.first-fixture-submission", baseRevision: 0 };
    const firstDraft = await makePacketDraft(firstScope, "Same fixture title", [{ url: "https://fixture.invalid/a" }]);
    const store = client as unknown as Parameters<typeof reservePacketDraftSend>[0];
    expect(await replacePacketDraft(client.kv, firstScope, undefined, firstDraft)).toBe(true);
    expect(await reservePacketDraftSend(store, firstScope, firstDraft, first)).toBe(true);

    const originalGet = client.kv.get;
    const key = packetSendKey(firstScope);
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    client.kv.get = async <T,>(k: string, workspace?: string) => {
      if (k === key && ++reads === 2) await held;
      return originalGet<T>(k, workspace);
    };
    try {
      await openDialog(false);
      await vi.waitFor(() => expect(reads).toBe(2));
      expect(root.textContent).toContain("Looking for a saved packet check");
      if (outcome !== "same address") {
        expect(await releasePacketDraftSend(store, firstScope, first, "not-posted")).toBe(true);
        if (outcome !== "no send") {
          const otherScope = { ...firstScope, projectId: outcome === "different project" ? "p-2" : firstScope.projectId };
          const other = { ...first, projectId: otherScope.projectId, submissionId: "r1.second-fixture-submission" };
          const otherDraft = outcome === "different project"
            ? await makePacketDraft(otherScope, "Same fixture title", [{ url: "https://fixture.invalid/b" }]) : firstDraft;
          if (outcome === "different project") expect(await replacePacketDraft(client.kv, otherScope, undefined, otherDraft)).toBe(true);
          expect(await reservePacketDraftSend(store, otherScope, otherDraft, other)).toBe(true);
        }
      }
      const calls = request.mock.calls.slice();
      const writes = compareMany.mock.calls.length + compareExchange.mock.calls.length;
      const bytes = JSON.stringify([...stored]);
      await act(async () => { release(); await held; });
      if (outcome === "same address") {
        await vi.waitFor(() => expect(root.textContent).toContain("Review closing send"));
        expect(request.mock.calls.slice(calls.length).map(([, method, path]) => [method, path])).toEqual([["GET", "/me"]]);
        const receiptPath = "/projects/p-1/research-packets/reserved-first-fixture-packet/submissions/r1.first-fixture-submission";
        nextAction = () => ({ ...first, state: "closed_without_publication", closedAt: 123 });
        await click("Check packet send");
        await vi.waitFor(() => expect(root.textContent).toContain("Your saved draft was kept"));
        expect(request.mock.calls.some(([, method, path]) => method === "GET" && path === receiptPath)).toBe(true);
        expect(await readPacketDraft(client.kv, firstScope)).toEqual(firstDraft);
      } else {
        await vi.waitFor(() => expect(root.textContent).not.toContain("Looking for a saved packet check"));
        expect(["Check packet send", "Review closing send", "Check preparation"].some(label =>
          [...root.querySelectorAll("button")].some(button => button.textContent === label))).toBe(false);
        expect(root.textContent).toContain("This saved packet send check is no longer available.");
        expect(request.mock.calls).toEqual(calls);
        expect(compareMany.mock.calls.length + compareExchange.mock.calls.length).toBe(writes);
        expect(JSON.stringify([...stored])).toBe(bytes);
      }
      expect(posts()).toEqual([]);
    } finally { release(); client.kv.get = originalGet; }
  },
);

it("can close packet send checks after changing workspace", async () => {
  const root = document.createElement("div");
  const onClose = vi.fn();
  try {
    await act(async () => render(h(PacketSendChecks, { onClose }), root));
    await act(async () => {
      client.context = { ...initialContext, workspace: "workspace2" };
      for (const handler of subscribers) handler(client.context);
    });
    expect(root.textContent).toContain("The Browser workspace or project changed.");
    const close = need([...root.querySelectorAll("button")].find(b => b.textContent === "Close"), "close missing");
    expect(close.disabled).toBe(false);
    await act(async () => { close.click(); close.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => render(null, root));
  }
});
