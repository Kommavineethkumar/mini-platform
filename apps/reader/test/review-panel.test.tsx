// @vitest-environment happy-dom
// The review panel rendered with a fake Portal client: a comment quotes the passage picked before focus moved to the box,
// a scan's page shows the text fallback, sharing waits for the text and lists what leaves.
import { MiniApiError, type Kv } from "@mini/sdk";
import { guardedHostFixture } from "../../../tools/e2e/guarded-host-fixture";
import { reviewDraftStore } from "../src/reviewDrafts";
import { savedReplyStore } from "../src/replyReceipts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { ReviewPanel, type ActiveReview, type ReviewPanelProps } from "../src/ReviewPanel";
import { ReviewClient, type Note, type PortalApi, type ReviewView, type RevisionPages } from "../src/review";
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const meta = { revision: 1, fileName: "plan.pdf", sha256: "abc", bytes: 10, pages: 2, textPages: 2, readable: true, createdAt: 1, createdBy: { id: "u1", name: "Rahul" } };
const view: ReviewView = { review: { id: "drv_1", title: "Plan", projectId: "prj_1", latestRevision: 2, canRevise: false }, revisions: [meta, { ...meta, revision: 2, sha256: "def" }], comments: [] };
const active = (over: Partial<ActiveReview> = {}): ActiveReview => ({ view, revision: 1, pages: [{ page: 1, text: "Intro", hasText: true }, { page: 2, text: "The error rate fell to two percent after the fix.", hasText: true }], textLayer: true, inexact: null, generation: 1, ...over });

function client() {
  const request = vi.fn(async (_a: string, method: string, path: string, _body?: unknown) => (method === "GET" ? (path.includes("document-reviews?") || path.endsWith("document-reviews") ? { reviews: [] } : view) : { comment: {} }));
  return { request, c: new ReviewClient({ request } as unknown as PortalApi, "acct") };
}
const base = { unavailable: "no portal", page: 2, local: null, projects: async () => [{ projectId: "prj_1", label: "Mini 1.4" }], onOpen: vi.fn(), onGoto: vi.fn(), onChanged: vi.fn(), onClose: vi.fn() };
const type = async (el: HTMLTextAreaElement | HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };
const submit = async (form: HTMLFormElement) => { await act(async () => { form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 0)); }); };

function draftDevice(): Required<Pick<Kv, "get" | "compareExchange">> {
  const records = new Map<string, string>();
  const canonical = (value: unknown) => JSON.stringify(value, (_key, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v);
  return {
    async get<T>(key: string, workspace?: string) {
      const stored = records.get(`${workspace}/${key}`);
      return stored === undefined ? undefined : JSON.parse(stored) as T;
    },
    async compareExchange(key, expected, next, workspace) {
      const scoped = `${workspace}/${key}`;
      if (records.get(scoped) !== canonical(expected)) return false;
      if (next === undefined) records.delete(scoped); else records.set(scoped, canonical(next));
      return true;
    },
  };
}
const control = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
async function press(label: string) {
  await vi.waitFor(() => expect(control(label)?.disabled, label).toBe(false));
  await act(async () => { control(label)?.click(); });
}

describe("review panel", () => {
  it("uses the confirmed private reply write when a subsequent device read would fail", async () => {
    const { c, request } = client();
    const kv = draftDevice();
    const hash = "a".repeat(64);
    const originalGet = kv.get.bind(kv);
    const originalExchange = kv.compareExchange.bind(kv);
    const replyKey = "reader.saved-reply-drafts.v1:acct";
    let confirmedWrite = false;
    let readsAfterWrite = 0;
    kv.get = async <T,>(key: string, workspace?: string) => {
      if (key === replyKey && confirmedWrite && ++readsAfterWrite === 1) throw new Error("Temporary device read failure");
      return originalGet<T>(key, workspace);
    };
    const write = vi.spyOn(kv, "compareExchange").mockImplementation(async (...args) => {
      const result = await originalExchange(...args);
      if (args[0] === replyKey && result) confirmedWrite = true;
      return result;
    });
    const note: Note = { id:"note_1", revision:1, contentHash:hash, body:"Original question", author:meta.createdBy, createdAt:1,
      anchor:{kind:"page", page:2, quote:null, prefix:null, suffix:null}, outdated:false,
      onLatest:{revision:2, state:"same_page", pages:[2]}, cites:{revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2"},
      reference:{reviewId:"drv_1", revision:1, page:2}, replies:[] };
    const show = () => act(() => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace="fixture-workspace"
      active={active({view:{...view, revisions:[{...meta, sha256:hash}, view.revisions[1]!], comments:[note], replyReceipts:1}})} selection={() => ""} />, host));
    await show();
    const field = () => must(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]'));
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    await type(field(), "Reply for later, not for Portal");
    await press("Keep reply draft");
    await vi.waitFor(() => expect(confirmedWrite).toBe(true));
    await vi.waitFor(() => expect(control("Restore saved reply")?.disabled).toBe(false));
    expect(field().value).toBe("");
    expect(readsAfterWrite).toBe(0);
    expect(write).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();

    // A later restore still verifies the exact saved row with a fresh read.
    await press("Restore saved reply");
    expect(field().value).toBe("");
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field().value).toBe("Reply for later, not for Portal"));
    expect(write).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it("retires only the confirmed removed private reply without a second device read", async () => {
    const { c, request } = client();
    const kv = draftDevice(), hash = "a".repeat(64), workspace = "fixture-workspace";
    const anchor = { reviewId:"drv_1", revision:1, contentHash:hash, page:2 };
    const storage = savedReplyStore(kv, "acct", workspace);
    await storage.keep({ ...anchor, commentId:"note_1", body:"Old private reply to remove" });
    await storage.keep({ ...anchor, commentId:"note_2", body:"Unrelated private reply to keep" });
    const originalGet = kv.get.bind(kv);
    const originalExchange = kv.compareExchange.bind(kv);
    const storageKey = "reader.saved-reply-drafts.v1:acct";
    let confirmed = false;
    let readsAfterRemove = 0;
    kv.get = async <T,>(key: string, scope?: string) => {
      if (key === storageKey && confirmed && ++readsAfterRemove === 1) throw new Error("Temporary read failure");
      return originalGet<T>(key, scope);
    };
    const write = vi.spyOn(kv, "compareExchange").mockImplementation(async (...args) => {
      const result = await originalExchange(...args);
      if (args[0] === storageKey && result) confirmed = true;
      return result;
    });
    const comment = (id: string, name: string): Note => ({ id, revision:1, contentHash:hash, body:"Fixture question", author:{ id, name }, createdAt:1,
      anchor:{kind:"page", page:2, quote:null, prefix:null, suffix:null}, outdated:false,
      onLatest:{revision:2, state:"same_page", pages:[2]}, cites:{revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2"},
      reference:{reviewId:"drv_1", revision:1, page:2}, replies:[] });
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace={workspace}
      active={active({view:{...view, revisions:[{...meta, sha256:hash}, view.revisions[1]!], comments:[comment("note_1", "Rahul"), comment("note_2", "Saori")], replyReceipts:1}})} selection={() => ""} />, host));
    const thread = (name: string) => {
      const field = must(host.querySelector<HTMLInputElement>(`[aria-label="Reply to ${name}"]`));
      const row = must(field.closest("li"));
      const remove = () => [...row.querySelectorAll("button")].find(b => b.textContent?.trim() === "Remove saved reply");
      return { field, remove };
    };
    const original = thread("Rahul");
    await vi.waitFor(() => expect(original.remove()?.disabled).toBe(false));
    await type(original.field, "New reply, still in the composer");
    await press("Remove saved reply");
    await vi.waitFor(() => expect(confirmed).toBe(true));
    await vi.waitFor(() => expect(original.remove()).toBeUndefined());
    expect(original.field.value).toBe("New reply, still in the composer");
    expect(thread("Saori").remove()).toBeDefined();
    expect(readsAfterRemove).toBe(0);
    expect(await originalGet(storageKey, workspace)).toMatchObject([{ commentId:"note_2", body:"Unrelated private reply to keep" }]);
    expect(write).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["removed", "replaced"] as const)("explains a stale Reader reply restore after another view %s the draft", async outcome => {
    const { c, request } = client();
    const kv = draftDevice(), hash = "a".repeat(64), workspace = "fixture-workspace";
    const storage = savedReplyStore(kv, "acct", workspace);
    const anchor = { reviewId:"drv_1", commentId:"note_1", revision:1, contentHash:hash, page:2 };
    const [old] = await storage.keep({ ...anchor, body:"First private reply" });
    const note: Note = { id:"note_1", revision:1, contentHash:hash, body:"Fixture question", author:meta.createdBy, createdAt:1,
      anchor:{kind:"page", page:2, quote:null, prefix:null, suffix:null}, outdated:false,
      onLatest:{revision:2, state:"same_page", pages:[2]}, cites:{revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2"},
      reference:{reviewId:"drv_1", revision:1, page:2}, replies:[] };
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace={workspace}
      active={active({view:{...view, revisions:[{...meta, sha256:hash}, view.revisions[1]!], comments:[note], replyReceipts:1}})} selection={() => ""} />, host));
    await vi.waitFor(() => expect(control("Restore saved reply")?.disabled).toBe(false));
    await storage.remove(must(old));
    if (outcome === "replaced") await storage.keep({ ...anchor, body:"Replacement private reply" });
    const writes = vi.spyOn(kv, "compareExchange");
    await press("Restore saved reply");
    const field = must(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]'));
    expect(field.value).toBe("");
    await vi.waitFor(() => expect(host.textContent).toContain("The saved reply changed in another Reader view."));
    if (outcome === "replaced") {
      await press("Restore saved reply");
      await vi.waitFor(() => expect(field.value).toBe("Replacement private reply"));
    } else {
      expect(control("Restore saved reply")).toBeUndefined();
    }
    expect(request).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("recovers saved reply drafts after a failed device read without posting or autosaving", async () => {
    const { c, request } = client();
    const kv = draftDevice();
    const hash = "a".repeat(64);
    await savedReplyStore(kv, "acct", "fixture-workspace").keep({
      reviewId:"drv_1", commentId:"note_1", revision:1, contentHash:hash, page:2, body:"Original private reply",
    });
    const original = kv.get.bind(kv);
    let reads = 0;
    let finish!: () => void;
    const hold = new Promise<void>(resolve => { finish = resolve; });
    kv.get = async <T,>(key: string, workspace?: string) => {
      if (key === "reader.saved-reply-drafts.v1:acct") {
        expect(workspace).toBe("fixture-workspace");
        if (++reads === 1) throw new Error("temporarily unreadable");
        await hold;
      }
      return original<T>(key, workspace);
    };
    const writes = vi.spyOn(kv, "compareExchange");
    const note: Note = { id:"note_1", revision:1, contentHash:hash, body:"Original question", author:meta.createdBy, createdAt:1,
      anchor:{kind:"page", page:2, quote:null, prefix:null, suffix:null}, outdated:false,
      onLatest:{revision:2, state:"same_page", pages:[2]}, cites:{revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2"},
      reference:{reviewId:"drv_1", revision:1, page:2}, replies:[] };
    await act(async () => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace="fixture-workspace"
      active={active({view:{...view, revisions:[{...meta, sha256:hash}, view.revisions[1]!], comments:[note], replyReceipts:1}})} selection={() => ""} />, host));
    await vi.waitFor(() => expect(host.textContent).toContain("Reader couldn't check saved reply drafts."));
    const box = must(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]'));
    await type(box, "New reply in progress");
    const retry = must(control("Retry saved reply drafts"), "Retry saved reply drafts");
    await act(() => { retry.click(); retry.click(); });
    expect(reads).toBe(2);
    expect(control("Restore saved reply")).toBeUndefined();
    await act(async () => { finish(); await hold; });
    await vi.waitFor(() => expect(control("Restore saved reply")?.disabled).toBe(true));
    expect(box.value).toBe("New reply in progress");
    expect(host.textContent).not.toContain("Reader couldn't check saved reply drafts.");
    expect(request).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("retries unreadable private comment storage without sending or losing new text", async () => {
    const { c, request } = client();
    const kv = draftDevice();
    const original = kv.get.bind(kv);
    let reads = 0;
    let finish!: () => void;
    const hold = new Promise<void>(resolve => { finish = resolve; });
    kv.get = async <T,>(key: string, workspace?: string) => {
      if (key === "reader.review-drafts.v1:acct") {
        expect(workspace).toBe("fixture-workspace");
        if (++reads === 1) throw new Error("temporarily unreadable");
        await hold;
      }
      return original<T>(key, workspace);
    };
    const writes = vi.spyOn(kv, "compareExchange");
    await act(async () => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace="fixture-workspace"
      active={active({view:{...view, commentReceipts:1}})} selection={() => ""} />, host));
    const box = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await type(box, "A new comment still in progress.");
    await vi.waitFor(() => expect(host.textContent).toContain("Mini couldn't read the drafts saved on this device."));
    const retry = must(control("Retry saved comment drafts"), "Retry saved comment drafts");
    await act(() => { retry.click(); retry.click(); });
    expect(reads).toBe(2);
    expect(control("Keep draft on device")).toBeUndefined();
    expect(control("Add comment")?.disabled).toBe(true);
    await act(async () => { finish(); await hold; });
    await vi.waitFor(() => expect(control("Keep draft on device")).toBeDefined());
    expect(box.value).toBe("A new comment still in progress.");
    expect(control("Add comment")?.disabled).toBe(false);
    expect(host.textContent).not.toContain("Mini couldn't read the drafts saved on this device.");
    expect(request).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("retries an unreadable pending-reply list locally without posting", async () => {
    const {c, request} = client();
    const kv = draftDevice();
    const original = kv.get.bind(kv);
    let reads = 0;
    let done!: () => void;
    const hold = new Promise<void>(resolve => { done = resolve; });
    kv.get = async <T,>(key: string, workspace?: string) => {
      if (key === "reader.pending-replies.v1:acct") {
        expect(workspace).toBe("fixture-workspace");
        if (++reads === 1) throw new Error("temporarily unreadable");
        await hold;
      }
      return original<T>(key, workspace);
    };
    const writes = vi.spyOn(kv, "compareExchange");
    const note: Note = { id:"note_1", revision:1, contentHash:"abc", body:"Original question", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] }, cites:{ revision:1, contentHash:"abc", page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    await act(async () => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace="fixture-workspace"
      active={active({ view:{ ...view, replyReceipts:1, comments:[note] } })} selection={() => ""} />, host));
    await vi.waitFor(() => expect(host.textContent).toContain("Reader couldn't check pending replies"));
    expect(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]')?.readOnly).toBe(true);
    const retry = control("Retry pending replies");
    expect(retry).toBeDefined();
    await act(() => { retry?.click(); retry?.click(); });
    expect(reads).toBe(2);
    expect(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]')?.readOnly).toBe(true);
    await act(async () => { done(); await hold; });
    await vi.waitFor(() => expect(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]')?.readOnly).toBe(false));
    expect(host.textContent).not.toContain("Reader couldn't check pending replies");
    expect(request).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
  });

  it("leaves Escape to the input method without closing the review or losing its comment", async () => {
    const { c, request } = client();
    const onClose = vi.fn();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} onClose={onClose} selection={() => "two percent"} />, host); });
    const box = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    box.focus();
    await type(box, "確認したい点");
    const pressEscape = (options: KeyboardEventInit = {}) =>
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options });
    const tracked = pressEscape();
    const flagged = pressEscape({ isComposing: true });
    const legacy = pressEscape();
    Object.defineProperty(legacy, "keyCode", { value: 229 });
    await act(() => {
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      box.dispatchEvent(tracked);
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      box.dispatchEvent(flagged);
      box.dispatchEvent(legacy);
      box.dispatchEvent(pressEscape({ repeat: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect([tracked, flagged, legacy].map(e => e.defaultPrevented)).toEqual([false, false, false]);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("確認したい点");
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
    await type(box, "");
    await act(() => { box.dispatchEvent(pressEscape()); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["comment", "submit"], ["reply", "submit"], ["comment", "keep"], ["reply", "keep"],
  ] as const)("keeps an unfinished Reader %s private when %s follows blur", async (kind, action) => {
    const { c, request } = client();
    const hash = "a".repeat(64);
    const note: Note = { id:"note-composition", revision:1, contentHash:hash, body:"Original question",
      author:meta.createdBy, createdAt:1, anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null },
      outdated:false, onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const workspace = "test-workspace", kv = draftDevice();
    const writes = vi.spyOn(kv, "compareExchange");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace={workspace}
      active={active({ view:{ ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], comments:[note] } })}
      selection={() => "two percent"} />, host));
    const field = must(host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      kind === "comment" ? "#note-body" : '[name="reply"]'));
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    await type(field, "Earlier draft");
    const form = must(field.form);
    const keep = must(control(kind === "comment" ? "Keep draft on device" : "Keep reply draft"));
    const nextFocus = action === "submit" && kind === "comment" ? must(control("Add comment")) : keep;
    expect(nextFocus.disabled).toBe(false);
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    const activate = () => action === "keep" ? keep.click()
      : form.dispatchEvent(new Event("submit", { bubbles:true, cancelable:true }));
    const interim = "まだ入力中", complete = "確認済み";
    await act(() => {
      field.focus();
      expect(document.activeElement).toBe(field);
      field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles:true }));
      field.value = interim;
      field.dispatchEvent(new Event("input", { bubbles:true }));
      nextFocus.focus();
      expect(document.activeElement).toBe(nextFocus);
      activate();
    });
    expect(posts(), "an unfinished blurred field must not post").toHaveLength(0);
    expect(writes, "an unfinished blurred field must not be kept").not.toHaveBeenCalled();
    expect(field.value).toBe(interim);
    expect(field.readOnly).toBe(false);

    await act(() => {
      field.value = complete;
      field.dispatchEvent(new CompositionEvent("compositionend", { bubbles:true }));
      field.dispatchEvent(new Event("input", { bubbles:true }));
    });
    expect(posts()).toHaveLength(0);
    expect(writes).not.toHaveBeenCalled();
    expect(field.value).toBe(complete);
    await act(() => { activate(); activate(); });
    if (action === "submit") {
      expect(posts()).toHaveLength(1);
      expect(posts()[0]?.[3]).toMatchObject({ body:complete });
      if (kind === "comment") expect(posts()[0]?.[3]).toMatchObject({ revision:1, page:2, contentHash:hash, quote:"two percent" });
      else expect(posts()[0]?.[2]).toBe("/document-reviews/drv_1/comments/note-composition/replies");
      expect(writes).not.toHaveBeenCalled();
    } else {
      await vi.waitFor(() => expect(writes).toHaveBeenCalledTimes(1));
      if (kind === "comment") {
        expect(await reviewDraftStore(kv, c.account, workspace).list()).toMatchObject([{ state:"saved", draft:{ body:complete, passage:{ quote:"two percent" } } }]);
      } else {
        expect(await savedReplyStore(kv, c.account, workspace).list()).toMatchObject([{ commentId:note.id, revision:1, contentHash:hash, page:2, body:complete }]);
      }
      expect(request).not.toHaveBeenCalled();
    }
  });

  it.each(["comment", "reply"])("keeps an unfinished review %s private until explicit submit", async (kind) => {
    const { c, request } = client();
    const note: Note = { id:"note-1", revision:1, contentHash:meta.sha256, body:"Original question",
      author:meta.createdBy, createdAt:1, anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null },
      outdated:false, onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:meta.sha256, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const kv = draftDevice();
    const keep = vi.spyOn(kv, "compareExchange");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace="test-workspace"
      active={active({ view:{ ...view, comments:[note] } })} selection={() => "two percent"} />, host));
    const field = must(host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      kind === "comment" ? "#note-body" : '[name="reply"]'));
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    await type(field, "Initial draft");
    const button = must(control(kind === "comment" ? "Keep draft on device" : "Keep reply draft"));
    expect(button.disabled).toBe(false);
    const form = must(field.form);
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    const send = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await act(() => {
      field.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      field.value = "途中";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      send();
      button.click();
    });
    expect(posts()).toHaveLength(0);
    expect(keep).not.toHaveBeenCalled();
    expect(field.value).toBe("途中");
    await act(() => {
      field.value = "確認済み";
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.dispatchEvent(new Event("compositionend", { bubbles: true }));
    });
    expect(posts()).toHaveLength(0);
    await act(() => { send(); send(); });
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[3]).toMatchObject({ body: "確認済み" });
  });

  it.each(["comment", "reply"])("does not post an old review %s after the Portal workspace changes", async (kind) => {
    const { c, request } = client();
    const note: Note = { id:"note-1", revision:1, contentHash:meta.sha256, body:"Original question",
      author:meta.createdBy, createdAt:1, anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null },
      outdated:false, onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:meta.sha256, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    let currentWorkspace = "original";
    const panel = () => <ReviewPanel {...base} client={c} draftWorkspace="original"
      isDraftScopeCurrent={(account, workspace) => account === "acct" && workspace === currentWorkspace}
      active={active({ view:{ ...view, comments:[note] } })} selection={() => "two percent"} />;
    await act(() => render(panel(), host));
    const field = must(host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
      kind === "comment" ? "#note-body" : '[name="reply"]'));
    await type(field, "Keep this in the original review");
    const form = must(field.form);
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    currentWorkspace = "other";
    await submit(form);
    expect(posts()).toHaveLength(0);
    expect(field.value).toBe("Keep this in the original review");
    currentWorkspace = "original";
    await submit(form);
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[3]).toMatchObject({ body: "Keep this in the original review" });
  });

  it.each([["comment", "button"], ["comment", "Escape"], ["reply", "button"], ["reply", "Escape"]] as const)("asks before closing a Reader %s draft via %s", async (kind, trigger) => {
    const { c, request } = client();
    const device = draftDevice();
    const read = vi.spyOn(device, "get"), write = vi.spyOn(device, "compareExchange");
    const onClose = vi.fn();
    const escapedPastReview = vi.fn();
    const note: Note = { id:"fictional-discussion", revision:1, contentHash:meta.sha256, body:"The fictional schedule",
      author:meta.createdBy, createdAt:1, anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null },
      outdated:false, onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:meta.sha256, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    function Fixture() {
      const [open, setOpen] = useState(true);
      return open ? <ReviewPanel {...base} client={c} active={active({ view:{ ...view, comments:[note] } })}
        draftKv={device} draftWorkspace="fixture" selection={() => ""} onClose={() => { onClose(); setOpen(false); }} />
        : <button type="button" onClick={() => setOpen(true)}>Reopen review fixture</button>;
    }
    const field = () => must(host.querySelector<HTMLInputElement | HTMLTextAreaElement>(kind === "comment" ? "#note-body" : '[name="reply"]'));
    const closeButton = () => must(host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]'));
    const dialog = () => host.querySelector('[role="alertdialog"]');
    const escape = () => new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    await act(() => render(<Fixture />, host));
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    const body = kind === "comment" ? "Fictional plan draft" : "Fictional reply about dates";
    field().focus();
    await type(field(), body);
    const readsBeforeClose = read.mock.calls.length;
    const ask = async () => {
      const origin = trigger === "button" ? closeButton() : field();
      origin.focus();
      await act(() => { if (trigger === "button") origin.click(); else origin.dispatchEvent(escape()); });
      return origin;
    };
    window.addEventListener("keydown", escapedPastReview);
    try {
      const origin = await ask();
      expect(onClose).not.toHaveBeenCalled();
      expect(dialog()).not.toBeNull();
      expect(dialog()?.textContent).not.toContain(body);
      const keep = must(control("Keep editing"));
      expect(document.activeElement).toBe(keep);
      if (trigger === "Escape") await act(() => { keep.dispatchEvent(escape()); });
      else await press("Keep editing");
      expect(dialog()).toBeNull();
      expect(field().value).toBe(body);
      expect(document.activeElement).toBe(origin);
      expect(escapedPastReview).not.toHaveBeenCalled();
      await ask();
      const discard = must(control("Discard and close"));
      await act(() => { discard.click(); discard.click(); });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(host.querySelector(".review")).toBeNull();
      expect(read).toHaveBeenCalledTimes(readsBeforeClose);
      expect(write).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
      await press("Reopen review fixture");
      expect(field().value).toBe("");
    } finally { window.removeEventListener("keydown", escapedPastReview); }
  });

  it("closes immediately after the comment was explicitly kept on this device", async () => {
    const { c, request } = client();
    const device = draftDevice();
    const keptReview = active({ view:{ ...view, revisions:[{ ...meta, sha256:"a".repeat(64) }, must(view.revisions[1])] } });
    const onClose = vi.fn();
    await act(() => render(<ReviewPanel {...base} client={c} active={keptReview} draftWorkspace="fixture"
      draftKv={device} selection={() => ""} onClose={onClose} />, host));
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await type(field, "Keep this fictional comment");
    await press("Keep draft on device");
    await vi.waitFor(() => expect(field.value).toBe(""));
    const stored = () => reviewDraftStore(device, "acct", "fixture").list();
    const before = await stored();
    expect(before).toHaveLength(1);
    await act(() => must(host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]')).click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="alertdialog"]')).toBeNull();
    expect(await stored()).toEqual(before);
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["close button", "Escape"] as const)("keeps the comment when %s arrives before a private draft save is confirmed", async trigger => {
    const { c, request } = client();
    const device = draftDevice();
    const keptReview = active({ view: { ...view, revisions: [{ ...meta, sha256: "a".repeat(64) }, must(view.revisions[1])] } });
    let finish!: (saved: boolean) => void;
    const held = new Promise<boolean>(resolve => { finish = resolve; });
    const store = vi.spyOn(device, "compareExchange").mockReturnValueOnce(held);
    const onClose = vi.fn();
    function Fixture() {
      const [open, setOpen] = useState(true);
      return open ? <ReviewPanel {...base} client={c} active={keptReview} draftWorkspace="fixture"
        draftKv={device} selection={() => ""} onClose={() => { onClose(); setOpen(false); }} /> : null;
    }
    try {
      await act(() => render(<Fixture />, host));
      const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
      const close = must(host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]'));
      await type(field, "Keep this draft even if storage refuses it");
      await press("Keep draft on device");
      await vi.waitFor(() => expect(store).toHaveBeenCalledTimes(1));
      await act(() => {
        if (trigger === "close button") close.click();
        else field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Keeping draft on this device…");
      await act(async () => { finish(false); await held; });
      expect(field.value).toBe("Keep this draft even if storage refuses it");
      await vi.waitFor(() => expect(host.textContent).toContain("storage is unavailable"));
      expect(host.textContent).not.toContain("Keeping draft on this device…");
      await act(() => close.click());
      expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    } finally { finish(false); }
  });

  it.each(["close button", "Escape"] as const)("keeps the reply when %s arrives before a private reply save is confirmed", async trigger => {
    const { c, request } = client();
    const device = draftDevice();
    const hash = "a".repeat(64);
    const note: Note = { id: "fixture-reply", revision: 1, contentHash: hash, body: "Review the plan",
      author: meta.createdBy, createdAt: 1, anchor: { kind: "page", page: 2, quote: null, prefix: null, suffix: null },
      outdated: false, onLatest: { revision: 2, state: "same_page", pages: [2] },
      cites: { revision: 1, contentHash: hash, page: 2, quote: null, text: "Revision 1, page 2" },
      reference: { reviewId: "drv_1", revision: 1, page: 2 }, replies: [] };
    const keptReview = active({ view: { ...view, comments: [note], revisions: [{ ...meta, sha256: hash }, must(view.revisions[1])] } });
    let finish!: (saved: boolean) => void;
    const held = new Promise<boolean>(resolve => { finish = resolve; });
    const store = vi.spyOn(device, "compareExchange").mockReturnValueOnce(held);
    const onClose = vi.fn();
    function Fixture() {
      const [open, setOpen] = useState(true);
      return open ? <ReviewPanel {...base} client={c} active={keptReview} draftWorkspace="fixture"
        draftKv={device} selection={() => ""} onClose={() => { onClose(); setOpen(false); }} /> : null;
    }
    try {
      await act(() => render(<Fixture />, host));
      const field = must(host.querySelector<HTMLInputElement>('[name="reply"]'));
      const close = must(host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]'));
      const body = "Keep this reply even if storage refuses it";
      await vi.waitFor(() => expect(field.readOnly).toBe(false));
      await type(field, body);
      await vi.waitFor(() => expect(control("Keep reply draft")?.disabled).toBe(false));
      await press("Keep reply draft");
      await vi.waitFor(() => expect(store).toHaveBeenCalledTimes(1));
      await act(() => {
        if (trigger === "close button") close.click();
        else field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(onClose).not.toHaveBeenCalled();
      expect(host.textContent).toContain("Keeping draft on this device…");
      await act(async () => { finish(false); await held; });
      await vi.waitFor(() => expect(host.textContent).toContain("Saved replies changed in another Reader view."));
      expect(field.value).toBe(body);
      expect(host.textContent).not.toContain("Keeping draft on this device…");
      await act(() => close.click());
      expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
      expect(onClose).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    } finally { finish(false); }
  });

  it("acknowledges an unsaved comment entered just before the close control runs", async () => {
    const { c, request } = client();
    const onClose = vi.fn();
    await act(() => render(<ReviewPanel {...base} client={c} active={active()} selection={() => ""} onClose={onClose} />, host));
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await act(() => {
      field.value = "Keep this fictional comment too";
      field.dispatchEvent(new Event("input", { bubbles:true }));
      must(host.querySelector<HTMLButtonElement>('button[aria-label="Close review"]')).click();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(host.querySelector('[role="alertdialog"]')).not.toBeNull();
    await press("Keep editing");
    expect(field.value).toBe("Keep this fictional comment too");
    expect(request).not.toHaveBeenCalled();
  });

  it("retires old revision and comment links as soon as the review closes", async () => {
    const { c, request } = client();
    const onClose = vi.fn(), onOpen = vi.fn(), onGoto = vi.fn();
    const note: Note = { id:"fixture-note", revision:1, contentHash:meta.sha256, body:"Original question",
      author:meta.createdBy, createdAt:1, anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null },
      outdated:false, onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:meta.sha256, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const panel = () => <ReviewPanel {...base} client={c} active={active({ view:{ ...view, comments:[note] } })}
      onClose={onClose} onOpen={onOpen} onGoto={onGoto} selection={() => ""} />;
    await act(() => render(panel(), host));
    const close = must(host.querySelector<HTMLButtonElement>('[aria-label="Close review"]'));
    const latest = must(control("Open revision 2"));
    const go = must(host.querySelector<HTMLButtonElement>(".note-go"));
    await act(() => { close.click(); latest.click(); go.click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    expect(onGoto).not.toHaveBeenCalled();
    await act(() => render(null, host));
    await act(() => render(panel(), host));
    await press("Open revision 2");
    expect(onOpen).toHaveBeenCalledExactlyOnceWith({ reviewId:"drv_1", revision:2, page:1 });
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
  });

  it("sends the current new comment once without changing its original selected passage", async () => {
    const { c, request } = client();
    let excerpt = "two percent";
    await act(() => render(<ReviewPanel {...base} client={c} active={active()} selection={() => excerpt} />, host));
    const box = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    const form = must(box.form);
    await type(box, "Old wording");
    excerpt = "after the fix";
    await act(() => {
      box.value = "Final wording";
      box.dispatchEvent(new Event("input", { bubbles: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    const posts = request.mock.calls.filter(([, method]) => method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.[3]).toMatchObject({ revision: 1, contentHash: "abc", page: 2, body: "Final wording", quote: "two percent" });
  });

  it("quotes the passage picked in the document, tied to the revision and hash on screen", async () => {
    const { c, request } = client();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} selection={() => "two percent"} />, host); });
    expect(host.textContent).toContain("Revision 1 of 2");
    expect(host.textContent).toContain("A newer revision exists");
    expect(host.querySelector(".note-quote")?.textContent).toBe("“two percent”");
    await type(must(host.querySelector("textarea"), "textarea"), "Which build?");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form"), "note form"));
    const post = must(request.mock.calls.find((x) => x[1] === "POST"), "POST call");
    expect(post[2]).toBe("/document-reviews/drv_1/comments");
    expect(post[3]).toMatchObject({ revision: 1, contentHash: "abc", page: 2, body: "Which build?", quote: "two percent" });
  });

  it.each([
    { id: "drv_other", projectId: "prj_1" },
    { id: "drv_1", projectId: "prj_other" },
  ])("keeps the current PDF when a comment refresh returns a different review or project: %j", async (identity) => {
    const { c, request } = client();
    const onChanged = vi.fn();
    request.mockImplementation(async (_account, method) => method === "POST" ? { comment: {} }
      : { ...view, review: { ...view.review, ...identity, title: "Wrong fixture review" } });
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} onChanged={onChanged} selection={() => "two percent"} />, host); });
    await type(must(host.querySelector("textarea"), "textarea"), "Which build?");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect(onChanged).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(host.textContent).toContain("Comment sent. Reopen the review to refresh it."));
    expect(host.textContent).not.toContain("Wrong fixture review");
  });

  it("P105 keeps an unsent comment on its original page and passage", async () => {
    const { c, request } = client();
    const display = (page: number, selection: string, revision = 1) => act(async () => {
      render(<ReviewPanel {...base} page={page} client={c} active={active({ revision })} selection={() => selection} />, host);
    });
    await display(2, "two percent");
    await type(must(host.querySelector("textarea")), "Which build?");
    await display(1, "Intro");
    expect(host.textContent).toContain("Draft is on revision 1, page 2");
    expect(must(host.querySelector("textarea")).value).toBe("Which build?");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    expect(request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
    // Opening a revision drops the active document while Reader downloads it.
    await act(async () => { render(<ReviewPanel {...base} client={c} active={null} selection={() => ""} />, host); });
    await display(1, "Intro", 2);
    expect(must(host.querySelector("textarea")).value).toBe("");
    expect(host.textContent).toContain("Return to draft on revision 1, page 2");
    await display(2, "after the fix");
    expect(host.querySelector(".note-quote")?.textContent).toBe("“two percent”");
    expect(must(host.querySelector("textarea")).value).toBe("Which build?");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    expect(request.mock.calls.filter(c => c[1] === "POST").map(c => c[3])).toMatchObject([
      { revision:1, contentHash:"abc", page:2, quote:"two percent", body:"Which build?" },
    ]);
  });

  it("P105 does not show a private draft after switching Portal accounts", async () => {
    const { request, c } = client();
    const other = new ReviewClient({request} as unknown as PortalApi, "other-account");
    const display = (client: ReviewClient) => act(async () => {
      render(<ReviewPanel {...base} client={client} active={active()} selection={() => "two percent"} />, host);
    });
    await display(c);
    await type(must(host.querySelector("textarea")), "Only for original account");
    await display(other);
    expect(must(host.querySelector("textarea")).value).toBe("");
    await display(c);
    expect(must(host.querySelector("textarea")).value).toBe("");
    expect(request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
  });

  it("does not restore older private draft text after another view updates the kept copy", async () => {
    const hash = "a".repeat(64);
    const v = { ...view, revisions:[{...meta, sha256:hash}, must(view.revisions[1])] };
    const displayed = active({view:v});
    const device = draftDevice();
    const store = reviewDraftStore(device, "acct", "workspace");
    const draft = { ref:{ reviewId:v.review.id, revision:1, page:2 }, body:"Earlier text", passage:null };
    await store.keep(hash, draft);
    const old = must((await store.list())[0]);
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const request = vi.fn(async (_a:string, _method:string, _path:string) => {
      await held;
      return {revision:v.revisions[0], textLayer:true, pages:displayed.pages};
    });
    const c = new ReviewClient({request} as unknown as PortalApi, "acct");
    try {
      await act(async () => render(<ReviewPanel {...base} client={c} active={displayed} selection={() => ""}
        draftKv={device} draftWorkspace="workspace" />, host));
      await press("Restore saved draft");
      expect(request.mock.calls.map(call => call[1])).toEqual(["GET"]);
      // Another view changed its own kept text before a send that was cancelled locally.
      await store.markPending(old.id, hash, {...draft, body:"Newer private text"});
      await store.restoreUnsent(old.id, undefined);
      const writes = vi.spyOn(device, "compareExchange");
      await act(async () => { release(); await held; });
      await vi.waitFor(() => expect(must(host.querySelector("textarea")).readOnly).toBe(false));
      expect(must(host.querySelector("textarea")).value).toBe("");
      expect(host.textContent).toContain("The saved draft changed in another Reader view.");
      await press("Restore saved draft");
      await vi.waitFor(() => expect(must(host.querySelector("textarea")).value).toBe("Newer private text"));
      expect(request.mock.calls.map(call => call[1])).toEqual(["GET","GET"]);
      expect(writes).not.toHaveBeenCalled();
      expect((await store.list())[0]?.draft.body).toBe("Newer private text");
    } finally { release(); }
  });

  it("P105 keeps a private draft across reopen without replacing newer text or auto-sending", async () => {
    const hash = "a".repeat(64);
    const v = { ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1], "second revision")] };
    const updated = active({ view:v });
    let allowed = true;
    let recheck: Promise<typeof v> | undefined;
    const request = vi.fn(async (_a: string, method: string, path: string, _body?: unknown) => {
      if (method === "POST") return { comment:{ id: "legacy-confirmed", revision: 1, contentHash: hash, anchor: { page: 2 } } };
      if (path.endsWith("/revisions/1")) {
        if (!allowed) throw new Error("Fixture cannot open original revision");
        return { revision:v.revisions[0], textLayer:true, pages:updated.pages };
      }
      return recheck ?? v;
    });
    const device = draftDevice();
    const display = (account = "acct", workspace = "workspace", page = 2) => act(async () => {
      const client = new ReviewClient({request} as unknown as PortalApi, account);
      render(<ReviewPanel {...base} client={client} page={page} active={updated} selection={() => "two percent"} draftKv={device} draftWorkspace={workspace} />, host);
    });
    const close = () => act(async () => render(null, host));
    await display();
    await type(must(host.querySelector("textarea")), "A saved private note.");
    await press("Keep draft on device");
    await vi.waitFor(() => expect(must(host.querySelector("textarea")).value).toBe(""));
    await close();
    await display("different-account");
    expect(control("Restore saved draft")).toBeUndefined();
    await display("acct", "other-workspace");
    expect(control("Restore saved draft")).toBeUndefined();
    await display();
    allowed = false;
    await press("Restore saved draft");
    await vi.waitFor(() => expect(host.textContent).toContain("Fixture cannot open original revision"));
    expect(must(host.querySelector("textarea")).value).toBe("");
    allowed = true;
    await type(must(host.querySelector("textarea")), "A newer open draft.");
    expect(control("Restore saved draft")?.disabled).toBe(true);
    expect(control("Keep draft on device")?.disabled).toBe(true);
    expect(must(host.querySelector("textarea")).value).toBe("A newer open draft.");
    await type(must(host.querySelector("textarea")), "");
    await press("Restore saved draft");
    await vi.waitFor(() => expect(must(host.querySelector("textarea")).value).toBe("A saved private note."));
    expect(host.querySelector(".note-quote")?.textContent).toBe("“two percent”");
    expect(request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
    let release!: (copy: typeof v) => void;
    recheck = new Promise(resolve => { release = resolve; });
    const form = () => must(host.querySelector<HTMLFormElement>(".note-form"));
    const reads = request.mock.calls.length;
    await submit(form());
    expect(request.mock.calls.slice(reads).map(c => c[1])).toEqual(["GET"]);
    await display("acct", "workspace", 1);
    await act(async () => { release(v); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(request.mock.calls.filter(c => c[1] === "POST")).toHaveLength(0);
    await display();
    expect(must(host.querySelector("textarea")).value).toBe("A saved private note.");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    expect(request.mock.calls.filter(c => c[1] === "POST").map(c => c[3])).toMatchObject([
      { revision:1, contentHash:hash, page:2, quote:"two percent", body:"A saved private note." },
    ]);
    await close();
    await display();
    expect(control("Restore saved draft")).toBeUndefined();
  });

  it.each(["missing note", "different page"] as const)("keeps the only private copy when a legacy Portal replies with a %s", async issue => {
    const hash = "a".repeat(64);
    const reviewed = { ...view, revisions: [{ ...meta, sha256: hash }, must(view.revisions[1])] };
    const opened = active({ view: reviewed });
    const reply = issue === "missing note" ? { comment: {} } :
      { comment: { id: "other-note", revision: 1, contentHash: hash, anchor: { page: 1 } } };
    const request = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
      if (method === "POST") return reply;
      if (path.endsWith("/revisions/1")) return { revision: reviewed.revisions[0], textLayer: true, pages: opened.pages };
      return reviewed;
    });
    const client = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const device = draftDevice();
    const storage = reviewDraftStore(device, "acct", "workspace");
    const body = "My only kept copy of this review note";
    await storage.keep(hash, { ref: { reviewId: view.review.id, revision: 1, page: 2 }, body, passage: null });
    await act(() => render(<ReviewPanel {...base} client={client} active={opened} selection={() => ""}
      draftKv={device} draftWorkspace="workspace" />, host));
    await vi.waitFor(() => expect(control("Restore saved draft")?.disabled).toBe(false));
    await press("Restore saved draft");
    await vi.waitFor(() => expect(must(host.querySelector<HTMLTextAreaElement>("#note-body")).value).toBe(body));
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    await vi.waitFor(() => expect(host.textContent).not.toContain("Waiting for Portal to confirm the send."));
    expect(await storage.list()).toMatchObject([{ state: "pending", draft: { body, ref: { page: 2 } } }]);
    expect(host.textContent).toContain("Portal didn't confirm this exact comment.");
    expect(host.textContent).toContain("View private copy");
    expect(host.textContent).toContain(body);
    const posts = request.mock.calls.filter(([, method]) => method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]?.[3]).toMatchObject({ page: 2, revision: 1, contentHash: hash, body });
    expect(posts[0]?.[3]).not.toHaveProperty("requestId");
  });

  it("offers a newly kept comment draft even if a follow-up device read would fail", async () => {
    const hash = "a".repeat(64);
    const updated = active({ view: { ...view, revisions: [{ ...meta, sha256: hash }, must(view.revisions[1])] } });
    const request = vi.fn(async (_a: string, _method: string, _path: string) =>
      ({ revision: updated.view.revisions[0], textLayer: true, pages: updated.pages }));
    const c = new ReviewClient({request} as unknown as PortalApi, "acct");
    const device = draftDevice();
    const read = vi.spyOn(device, "get");
    const swap = device.compareExchange;
    const write = vi.spyOn(device, "compareExchange").mockImplementationOnce(async (...args) => {
      const confirmed = await swap(...args);
      if (confirmed) read.mockRejectedValueOnce(new Error("Synthetic next device read unavailable"));
      return confirmed;
    });
    await act(() => render(<ReviewPanel {...base} client={c} active={updated} selection={() => "two percent"}
      draftKv={device} draftWorkspace="workspace" />, host));
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    const body = "A note to finish tomorrow.";
    await type(field, body);
    await vi.waitFor(() => expect(control("Keep draft on device")?.disabled).toBe(false));
    const reads = read.mock.calls.length;
    await press("Keep draft on device");
    await vi.waitFor(() => expect(field.value).toBe(""));
    expect(control("Restore saved draft")?.disabled).toBe(false);
    expect(read.mock.calls).toHaveLength(reads + 1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
    read.mockRestore();
    await press("Restore saved draft");
    await vi.waitFor(() => expect(field.value).toBe(body));
    expect(write).toHaveBeenCalledTimes(1);
    expect(request.mock.calls.map(([, method]) => method)).toEqual(["GET"]);
  });

  it.each(["final paste", "cleared", "interim composition", "old scope"] as const)(
    "keeps only the exact live Reader comment at activation: %s", async scenario => {
      const { c, request } = client();
      const workspace = "test-workspace";
      const hash = "a".repeat(64);
      const device = draftDevice();
      const keep = vi.spyOn(device, "compareExchange");
      let scopeCurrent = true;
      const review = active({ view: { ...view, revisions: [{ ...meta, sha256: hash }, must(view.revisions[1])] } });
      await act(() => render(<ReviewPanel {...base} client={c} active={review} selection={() => "two percent"}
        draftKv={device} draftWorkspace={workspace} isDraftScopeCurrent={() => scopeCurrent} />, host));
      const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
      await type(field, "Earlier private comment");
      const button = await vi.waitFor(() => {
        const keep = must(control("Keep draft on device"));
        expect(keep.disabled).toBe(false);
        return keep;
      });
      const final = scenario === "cleared" ? "" : scenario === "interim composition" ? "途中" : "Final private comment";
      await act(async () => {
        if (scenario === "old scope") scopeCurrent = false;
        if (scenario === "interim composition") field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        field.value = final;
        // Activation can arrive before Reader has processed the matching input event.
        button.click();
        await new Promise(resolve => setTimeout(resolve, 0));
      });
      if (scenario === "final paste") {
        await vi.waitFor(() => expect(control("Restore saved draft")).toBeDefined());
        expect(keep).toHaveBeenCalledTimes(1);
        expect(await reviewDraftStore(device, c.account, workspace).list()).toMatchObject([{ hash, state: "saved", draft: {
          ref: { reviewId: view.review.id, revision: 1, page: 2, quote: "two percent" },
          body: final, passage: { quote: "two percent" },
        } }]);
        expect(field.value).toBe("");
      } else {
        expect(keep).not.toHaveBeenCalled();
        expect(control("Restore saved draft")).toBeUndefined();
      }
      expect(request).not.toHaveBeenCalled();
    },
  );

  it("keeps newer comment text when the earlier private draft save finishes", async () => {
    const { c, request } = client();
    const hash = "a".repeat(64);
    const updated = active({ view: { ...view, revisions: [{ ...meta, sha256: hash }, must(view.revisions[1])] } });
    const device = draftDevice();
    const swap = device.compareExchange;
    let release: () => void = () => { throw new Error("missing draft save hold"); };
    const hold = new Promise<void>(resolve => { release = resolve; });
    const put = vi.spyOn(device, "compareExchange").mockImplementationOnce(async (...args) => {
      await hold;
      return swap(...args);
    });
    await act(() => render(<ReviewPanel {...base} client={c} active={updated} selection={() => "two percent"}
      draftKv={device} draftWorkspace="workspace" />, host));
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await type(field, "Earlier text");
    const keep = must(control("Keep draft on device"));
    expect(keep.disabled).toBe(false);
    await act(() => {
      keep.click();
      field.value = "Newer text before the save lock rendered";
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(1));
    expect(field.value).toBe("Newer text before the save lock rendered");
    await act(async () => { release(); await hold; });
    await vi.waitFor(() => expect(control("Restore saved draft")).toBeDefined());
    expect(field.value).toBe("Newer text before the save lock rendered");
    expect(await reviewDraftStore(device, "acct", "workspace").list()).toMatchObject([{ state: "saved", draft: { body: "Earlier text" } }]);
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(0);
  });

  it.each(["comment owns focus", "Restore owns focus"] as const)(
    "leaves a composing Reader comment untouched when restoring a saved draft (%s)", async focus => {
      const hash = "a".repeat(64);
      const revision = { ...meta, sha256: hash };
      const fixture = active({ view: { ...view, revisions: [revision, must(view.revisions[1])] } });
      const { c, request } = client();
      c.revision = vi.fn().mockResolvedValue({ revision, textLayer: true, pages: fixture.pages });
      const device = draftDevice();
      const store = reviewDraftStore(device, c.account, "workspace");
      const body = "The exact saved private draft";
      await store.keep(hash, { ref: { reviewId: view.review.id, revision: 1, page: 2 }, body, passage: null });
      const writes = vi.spyOn(device, "compareExchange");
      await act(() => render(<ReviewPanel {...base} client={c} active={fixture} selection={() => ""}
        draftWorkspace="workspace" draftKv={device} />, host));
      await vi.waitFor(() => expect(control("Restore saved draft")?.disabled).toBe(false));
      const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
      const restore = must(control("Restore saved draft"));
      const interim = "まだ入力中";
      await act(() => {
        field.focus();
        field.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        field.value = interim;
        if (focus === "Restore owns focus") restore.focus();
        expect(document.activeElement).toBe(focus === "Restore owns focus" ? restore : field);
        restore.click();
      });
      expect(c.revision).not.toHaveBeenCalled();
      expect(writes).not.toHaveBeenCalled();
      expect(field.value).toBe(interim);
      expect(field.readOnly).toBe(false);
      await act(() => {
        field.value = "";
        field.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
      });
      await press("Restore saved draft");
      await vi.waitFor(() => expect(field.value).toBe(body));
      expect(c.revision).toHaveBeenCalledExactlyOnceWith(view.review.id, 1);
      expect(writes).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    },
  );

  it.each(["changed page", "newer typed text"])("ignores a late private draft restore after %s", async change => {
    const hash = "a".repeat(64);
    const revision = { ...meta, sha256: hash };
    const fixture = active({ view: { ...view, revisions: [revision, must(view.revisions[1])] } });
    const exact: RevisionPages = { revision, textLayer: true, pages: fixture.pages };
    let deliver: (value: RevisionPages) => void = () => {};
    const delayed = new Promise<RevisionPages>(resolve => { deliver = resolve; });
    const revisionCall = vi.fn().mockReturnValueOnce(delayed).mockResolvedValue(exact);
    const { c, request } = client();
    c.revision = revisionCall;
    const device = draftDevice();
    const storage = reviewDraftStore(device, c.account, "workspace");
    await storage.keep(hash, { ref: { reviewId: view.review.id, revision: 1, page: 2 }, body: "Stored private comment", passage: null });
    const display = (page: number) => act(() => render(<ReviewPanel {...base} page={page} client={c} active={fixture}
      selection={() => ""} draftKv={device} draftWorkspace="workspace" />, host));
    const field = () => must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await display(2);
    await vi.waitFor(() => expect(control("Restore saved draft")?.disabled).toBe(false));
    const restore = must(control("Restore saved draft"));
    await act(() => {
      restore.click();
      if (change === "newer typed text") {
        field().value = "Newer draft from this page";
        field().dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    expect(revisionCall).toHaveBeenCalledOnce();
    if (change === "changed page") await display(1);
    await act(async () => { deliver(exact); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(field().value).toBe(change === "changed page" ? "" : "Newer draft from this page");
    expect(field().readOnly).toBe(false);
    expect(await storage.list()).toMatchObject([{ state: "saved", draft: { body: "Stored private comment" } }]);
    if (change === "changed page") await display(2); else await type(field(), "");
    await press("Restore saved draft");
    await vi.waitFor(() => expect(field().value).toBe("Stored private comment"));
    expect(request).not.toHaveBeenCalled();
  });

  it.each([false, true])("keeps an edited comment unsent if its page changes during preparation (kept: %s)", async (kept) => {
    const hash = "a".repeat(64);
    const reviewed = { ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], commentReceipts:1 as const };
    const fixture = active({ view:reviewed });
    const device = draftDevice();
    const storage = reviewDraftStore(device, "acct", "fixture");
    const replace = device.compareExchange.bind(device);
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const preparing = new Promise<void>(resolve => { entered = resolve; });
    let pause = true;
    vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      if (pause && Array.isArray(args[2]) && args[2].some(row => row.state === "pending")) {
        pause = false;
        entered();
        await hold;
      }
      return replace(...args);
    });
    const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") return { requestId:(body as { requestId:string }).requestId,
        comment:{ id:"posted", revision:1, contentHash:hash, anchor:{ page:2 } } };
      if (path.endsWith("/revisions/1")) return { revision:reviewed.revisions[0], textLayer:true, pages:fixture.pages };
      return reviewed;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const show = (page: number) => act(() => render(<ReviewPanel {...base} client={c} draftKv={device}
      draftWorkspace="fixture" page={page} active={fixture} selection={() => "two percent"} />, host));
    const field = () => must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    await show(2);
    if (kept) {
      await type(field(), "Original private draft");
      await press("Keep draft on device");
      await press("Restore saved draft");
      await vi.waitFor(() => expect(field().value).toBe("Original private draft"));
    }
    await type(field(), "Updated private draft");
    try {
      await submit(must(field().form));
      await preparing;
      await show(1);
    } finally { release(); }
    await vi.waitFor(() => expect(must(control("Add comment")).disabled).toBe(true));
    await vi.waitFor(async () => expect(await storage.list()).toMatchObject(kept ? [
      { state:"saved", draft:{ body:"Updated private draft", ref:{ page:2, quote:"two percent" } } },
    ] : []));
    expect(posts()).toHaveLength(0);
    if (kept) await act(() => render(null, host));
    await show(2);
    if (kept) await press("Restore saved draft");
    await vi.waitFor(() => expect(field().value).toBe("Updated private draft"));
    await submit(must(field().form));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[3]).toMatchObject({ body:"Updated private draft", page:2, quote:"two percent" });
    expect(await storage.list()).toEqual([]);
  });

  it.each([false, true])("recovers a lost first comment reply without requiring Keep draft (other draft: %s)", async (kept) => {
    const hash = "a".repeat(64);
    const reviewed = { ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], commentReceipts:1 as const };
    const device = draftDevice();
    let id = "";
    let matches = false;
    const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") {
        id = (body as { requestId?:string }).requestId ?? "";
        throw new Error("Fixture lost the successful comment response");
      }
      if (path.includes("/comment-requests/")) return { requestId:id, commentId:"first-comment", revision:1, contentHash:hash, page:matches ? 2 : 1 };
      if (path.endsWith("/revisions/1")) return { revision:reviewed.revisions[0], textLayer:true, pages:active().pages };
      return reviewed;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const show = () => act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => "two percent"} />, host));
    const field = () => must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    await show();
    if (kept) {
      await type(field(), "A separate private draft");
      await press("Keep draft on device");
      await vi.waitFor(() => expect(field().value).toBe(""));
    }
    await type(field(), "New comment, no private Keep step");
    await submit(must(field().form));
    expect(posts()).toHaveLength(1);
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(posts()[0]?.[3]).toMatchObject({ body:"New comment, no private Keep step", page:2, quote:"two percent" });
    await act(() => render(null, host));
    await show();
    expect(field().value).toBe("");
    await press("Check Portal");
    await vi.waitFor(() => expect(host.textContent).toContain("didn't confirm this exact comment"));
    expect(request.mock.calls.filter(([, , path]) => path.endsWith(id))).toHaveLength(1);
    await type(field(), "Do not post while awaiting confirmation");
    expect(control("Add comment")?.disabled).toBe(true);
    await submit(must(field().form));
    expect(posts()).toHaveLength(1);
    await type(field(), "");
    matches = true;
    await press("Check Portal");
    await vi.waitFor(() => expect(control("Check Portal")).toBeUndefined());
    expect(request.mock.calls.filter(([, , path]) => path.endsWith(id))).toHaveLength(2);
    expect(posts()).toHaveLength(1);
    const rows = await reviewDraftStore(device, "acct", "fixture").list();
    if (kept) {
      expect(rows).toMatchObject([{ state:"saved", draft:{ body:"A separate private draft" } }]);
      await press("Restore saved draft");
      await vi.waitFor(() => expect(field().value).toBe("A separate private draft"));
    } else expect(rows).toEqual([]);
  });

  it("shows an earlier unconfirmed comment from another Reader pane without losing this draft", async () => {
    const hash = "a".repeat(64);
    const reviewed = { ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], commentReceipts:1 as const };
    const device = draftDevice();
    let firstId = "";
    const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") {
        const { requestId } = body as { requestId:string };
        if (!firstId) {
          firstId = requestId;
          throw new Error("Fixture lost the successful response in the other pane");
        }
        return { requestId, comment:{ id:"later-comment", revision:1, contentHash:hash, anchor:{ page:2 } } };
      }
      if (path.endsWith(firstId) && firstId) return { requestId:firstId, commentId:"first-comment", revision:1, contentHash:hash, page:2 };
      return reviewed;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const peer = document.createElement("div");
    const show = (destination: HTMLElement) => act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => "two percent"} />, destination));
    const field = (root = host) => must(root.querySelector<HTMLTextAreaElement>("#note-body"));
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    try {
      await show(host);
      await show(peer);
      await type(field(), "Keep my current draft");
      await type(field(peer), "Earlier attempt");
      await submit(must(field(peer).form));
      expect(posts()).toHaveLength(1);
      expect(control("Check Portal")).toBeUndefined();
      const originalGet = device.get.bind(device);
      let reads = 0;
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      device.get = async <T,>(key: string, workspace?: string) => {
        if (key === "reader.review-drafts.v1:acct" && ++reads === 2) await held;
        return originalGet<T>(key, workspace);
      };
      try {
        await submit(must(field().form));
        await vi.waitFor(() => expect(reads).toBe(2));
        expect(host.textContent).toContain("Check the earlier comment first. Nothing was sent.");
        expect(control("Add comment")?.disabled).toBe(true);
        expect(posts()).toHaveLength(1);
        expect(field().value).toBe("Keep my current draft");
      } finally {
        await act(async () => { release(); await held; });
        device.get = originalGet;
      }
      await press("Check Portal");
      await vi.waitFor(() => expect(control("Check Portal")).toBeUndefined());
      expect(posts()).toHaveLength(1);
      expect(field().value).toBe("Keep my current draft");
      await vi.waitFor(() => expect(control("Add comment")?.disabled).toBe(false));
      await submit(must(field().form));
      expect(posts()).toHaveLength(2);
      expect(posts()[1]?.[3]).toMatchObject({ body:"Keep my current draft" });
    } finally { await act(() => render(null, peer)); }
  });

  it("does not claim Reader comment cleanup failed after its exact private check was cleared", async () => {
    const hash = "a".repeat(64);
    const reviewed = { ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], commentReceipts:1 as const };
    const device = draftDevice();
    const originalGet = device.get.bind(device);
    const exchange = device.compareExchange.bind(device);
    const storageKey = "reader.review-drafts.v1:acct";
    let cleared = false;
    let readsAfterClear = 0;
    device.get = async <T,>(key: string, workspace?: string) => {
      if (key === storageKey && cleared && ++readsAfterClear === 1) throw new Error("Temporary Reader device read failure");
      return originalGet<T>(key, workspace);
    };
    const writes = vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      const result = await exchange(...args);
      if (result && args[0] === storageKey && Array.isArray(args[1]) && args[1].some(row => row.state === "pending") &&
          (!Array.isArray(args[2]) || !args[2].some(row => row.state === "pending"))) cleared = true;
      return result;
    });
    const request = vi.fn(async (_account: string, method: string, _path: string, body?: unknown) => method === "POST"
      ? { requestId:(body as {requestId: string}).requestId, comment:{ id:"posted-note", revision:1, contentHash:hash, anchor:{ page:2 } } }
      : reviewed);
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => "two percent"} />, host));
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await type(field, "Separate private review draft");
    await press("Keep draft on device");
    await vi.waitFor(() => expect(field.value).toBe(""));
    await type(field, "New public review comment");
    await submit(must(field.form));
    await vi.waitFor(() => expect(cleared).toBe(true));
    await vi.waitFor(() => expect(host.textContent).toContain("Portal confirmed this comment"));
    expect(host.textContent).not.toContain("couldn't clear this device's check");
    expect(control("Retry local cleanup")).toBeUndefined();
    expect(control("Check Portal")).toBeUndefined();
    expect(readsAfterClear).toBe(0);
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect(writes).toHaveBeenCalledTimes(3);
    expect(await originalGet(storageKey, "fixture")).toMatchObject([{ state:"saved", draft:{ body:"Separate private review draft" } }]);
  });

  it.each(["direct", "recovered"])("does not call a confirmed Reader comment uncertain after local cleanup fails (%s)", async (confirmation) => {
    const hash = "a".repeat(64);
    const reviewed = { ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], commentReceipts:1 as const };
    const device = draftDevice();
    const exchange = device.compareExchange.bind(device);
    let failCleanup = true;
    vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      if (failCleanup && Array.isArray(args[1]) && args[1].some(r => r.state === "pending") &&
          (!Array.isArray(args[2]) || !args[2].some(r => r.state === "pending"))) {
        failCleanup = false;
        throw new Error("Fixture failed to clear the local check");
      }
      return exchange(...args);
    });
    let id = "";
    const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") {
        id = (body as { requestId:string }).requestId;
        if (confirmation === "recovered") throw new Error("Fixture lost successful send reply");
        return { requestId:id, comment:{ id:"first-comment",revision:1,contentHash:hash,anchor:{page:2} } };
      }
      if (path.endsWith("/revisions/1")) return { revision:reviewed.revisions[0], textLayer:true, pages:active().pages };
      if (path.includes("/comment-requests/")) return { requestId:id, commentId:"first-comment",revision:1,contentHash:hash,page:2 };
      return reviewed;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => "two percent"} />, host));
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"));
    await type(field, "Separate kept draft");
    await press("Keep draft on device");
    await vi.waitFor(() => expect(field.value).toBe(""));
    await type(field, "Confirmed comment");
    await submit(must(field.form));
    if (confirmation === "recovered") await press("Check Portal");
    await vi.waitFor(() => expect(host.textContent).toContain("Portal confirmed this comment"));
    expect(host.textContent).not.toContain("A send was not confirmed");
    expect(control("Check Portal")).toBeUndefined();
    await vi.waitFor(() => expect(control("Retry local cleanup")?.disabled).toBe(false));
    const calls = request.mock.calls.length;
    await press("Retry local cleanup");
    await vi.waitFor(() => expect(control("Retry local cleanup")).toBeUndefined());
    expect(request.mock.calls).toHaveLength(calls);
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect(await reviewDraftStore(device, "acct", "fixture").list()).toMatchObject([{ state:"saved", draft:{ body:"Separate kept draft" } }]);
    await press("Restore saved draft");
    await vi.waitFor(() => expect(field.value).toBe("Separate kept draft"));
  });

  it.each([
    ["comment", false], ["reply", false], ["comment", true], ["reply", true],
  ] as const)("keeps a confirmed %s separate from a failed review refresh (incomplete reply: %s)", async (kind, incomplete) => {
    const comment: Note = { id:"note_refresh", revision:1, contentHash:meta.sha256, body:"Original figures",
      author:meta.createdBy, createdAt:1, anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null },
      outdated:false, onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:meta.sha256, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const request = vi.fn(async (_account: string, method: string, _path: string) => {
      if (method === "POST") return kind === "comment" ? { comment } : { reply:{ id:"reply_refresh", cites:comment.cites } };
      if (incomplete) return {};
      throw new Error("Fixture cannot reload the review");
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(() => render(<ReviewPanel {...base} client={c} active={active({ view:{ ...view, comments:[comment] } })}
      selection={() => ""} />, host));
    const field = must(host.querySelector<HTMLTextAreaElement | HTMLInputElement>(
      kind === "comment" ? "#note-body" : '[aria-label="Reply to Rahul"]'), "message field");
    await type(field, "Saved before refresh.");
    await submit(must(field.form, "message form"));
    expect(request.mock.calls.map(call => call[1])).toEqual(["POST", "GET"]);
    expect(field.value).toBe("");
    expect(host.textContent).toContain(kind === "comment" ? "Comment sent." : "Reply sent.");
    expect(host.textContent).toContain("Reopen the review to refresh it");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("keeps a delayed send error and its unsent text with the originating review", async () => {
    let reject!: (reason: Error) => void;
    const held = new Promise<never>((_resolve, fail) => { reject = fail; });
    const request = vi.fn(async (_account: string, method: string, _path: string) => {
      if (method === "POST") return held;
      return view;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const other = { ...view, review:{ ...view.review, id:"drv_2", title:"Separate plan" } };
    const show = (v: ReviewView) => act(() => render(<ReviewPanel {...base} client={c}
      active={active({ view:v })} selection={() => ""} />, host));
    const field = () => must(host.querySelector<HTMLTextAreaElement>("#note-body"), "comment field");
    await show(view);
    await type(field(), "Original review text");
    await submit(must(field().form, "comment form"));
    await show(other);
    await act(() => { reject(new Error("First review send failed")); });
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    expect(host.textContent).toContain("Separate plan");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(field().value).toBe("");
    await show(view);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("First review send failed");
    expect(field().value).toBe("Original review text");
    expect(request.mock.calls.map(call => call[1])).toEqual(["POST"]);
  });

  it("sends one review comment while its first submission is still pending", async () => {
    let release = () => {};
    const pending = new Promise<void>((resolve) => { release = resolve; });
    const request = vi.fn(async (_account: string, method: string, _path: string, _body?: unknown) => {
      if (method === "POST") { await pending; return { comment: {} }; }
      return view;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} selection={() => "two percent"} />, host); });
    const field = must(host.querySelector<HTMLTextAreaElement>("#note-body"), "element");
    const form = must(host.querySelector<HTMLFormElement>(".note-form"), "element");
    const posts = () => request.mock.calls.filter((call) => call[1] === "POST");
    await type(field, "First note");
    try {
      await act(async () => {
        form.requestSubmit();
        form.requestSubmit();
      });
      expect(posts()).toHaveLength(1);
      expect(field.readOnly).toBe(true);
      await submit(form);
      expect(posts()).toHaveLength(1);
    } finally {
      await act(async () => { release(); await new Promise((r) => setTimeout(r, 0)); });
    }
    expect(field.value).toBe("");
    expect(field.readOnly).toBe(false);
    await type(field, "A separate follow-up");
    await submit(form);
    expect(posts().map((call) => call[3])).toMatchObject([
      { body: "First note", revision: 1, page: 2 },
      { body: "A separate follow-up", revision: 1, page: 2 },
    ]);
  });

  it("keeps a reply with its original thread across revision and review changes without posting", async () => {
    const myView = (reviewId: string): ReviewView => {
      const note: Note = { id:"note_same", revision:1, contentHash:"abc", body:"Original finding", author:meta.createdBy, createdAt:1,
        anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
        onLatest:{ revision:2, state:"same_page", pages:[2] },
        cites:{ revision:1, contentHash:"abc", page:2, quote:null, text:"Revision 1, page 2" },
        reference:{ reviewId, revision:1, page:2 }, replies:[] };
      return { ...view, review:{ ...view.review, id:reviewId }, comments:[note] };
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const request = vi.fn(async (_account: string, method: string, _path: string, _body?: unknown) => {
      if (method === "POST") { await gate; return { reply:{} }; }
      return myView("drv_1");
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const onChanged = vi.fn();
    const show = (id: string, revision: number, client = c) => act(() => {
      render(<ReviewPanel {...base} client={client} onChanged={onChanged} active={active({ view:myView(id), revision })} selection={() => ""} />, host);
    });
    const field = () => must(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]'), "reply field");
    const posts = () => request.mock.calls.filter((call) => call[1] === "POST");
    await show("drv_1", 1);
    await type(field(), "First review reply");
    await show("drv_1", 2);
    expect(field().value).toBe("First review reply");
    await show("drv_2", 1);
    expect(field().value).toBe("");
    await type(field(), "Second review reply");
    await show("drv_1", 1);
    expect(field().value).toBe("First review reply");
    expect(posts()).toHaveLength(0);
    try {
      await act(() => {
        const reply = field();
        reply.value = "First review reply, with the final words";
        reply.dispatchEvent(new Event("input", { bubbles: true }));
        const form = must(reply.form, "reply form");
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(posts().map((call) => [call[2], call[3]])).toEqual([
        ["/document-reviews/drv_1/comments/note_same/replies", { body:"First review reply, with the final words" }],
      ]);
      await show("drv_2", 1);
      expect(field().value).toBe("Second review reply");
    } finally {
      await act(async () => { release(); await new Promise((r) => setTimeout(r, 0)); });
    }
    expect(onChanged).not.toHaveBeenCalled();
    expect(field().value).toBe("Second review reply");
    await show("drv_1", 1);
    expect(field().value).toBe("");
    await show("drv_2", 1);
    expect(field().value).toBe("Second review reply");
    const otherAccount = new ReviewClient({ request } as unknown as PortalApi, "other");
    await show("drv_2", 1, otherAccount);
    expect(field().value).toBe("");
    expect(posts()).toHaveLength(1);
  });

  it.each(["final paste", "cleared", "interim composition"] as const)("keeps only the live Reader reply at the exact Keep activation: %s", async action => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_live_keep", revision:1, contentHash:hash, body:"Original comment", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const { c, request } = client();
    const kv = draftDevice();
    const keep = vi.spyOn(kv, "compareExchange");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={kv} draftWorkspace="test-workspace"
      active={active({ view:{ ...view, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], comments:[note] } })} selection={() => ""} />, host));
    const reply = must(host.querySelector<HTMLInputElement>('[name="reply"]'));
    await vi.waitFor(() => expect(reply.readOnly).toBe(false));
    await type(reply, "Earlier text");
    const button = must(control("Keep reply draft"));
    const latest = action === "final paste" ? "Exactly the final privately kept reply" : action === "cleared" ? "" : "途中";
    await act(async () => {
      if (action === "interim composition") reply.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      reply.value = latest;
      reply.dispatchEvent(new Event("input", { bubbles: true }));
      button.click();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    if (action === "final paste") {
      await vi.waitFor(() => expect(control("Restore saved reply")).toBeDefined());
      expect(keep).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(keep.mock.calls[0]?.[2])).toContain(latest);
      expect(reply.value).toBe("");
      await press("Restore saved reply");
      await vi.waitFor(() => expect(reply.value).toBe(latest));
    } else {
      expect(keep).not.toHaveBeenCalled();
      expect(control("Restore saved reply")).toBeUndefined();
      expect(reply.value).toBe(latest);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps an unsent reply privately and restores it only to the original review and comment", async () => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_saved", revision:1, contentHash:hash, body:"Original comment", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const device = draftDevice();
    const { request } = client();
    const show = (account = "acct", workspace = "workspace", reviewId = "drv_1", contentHash = hash) => act(() => {
      const c = new ReviewClient({ request } as unknown as PortalApi, account);
      const v = { ...view, review:{ ...view.review, id:reviewId }, revisions:[{ ...meta, sha256:contentHash }, must(view.revisions[1])],
        comments:[{ ...note, contentHash, reference:{ ...note.reference, reviewId } }] };
      render(<ReviewPanel {...base} client={c} active={active({ view:v })} selection={() => ""}
        draftKv={device} draftWorkspace={workspace} />, host);
    });
    const field = () => must(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]'));
    await show();
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    await type(field(), "Only my unsent reply");
    await press("Keep reply draft");
    await vi.waitFor(() => expect(control("Restore saved reply")).toBeDefined());
    expect(field().value).toBe("");
    expect(request).not.toHaveBeenCalled();
    await act(() => render(null, host));
    for (const scope of [
      ["other", "workspace", "drv_1", hash],
      ["acct", "other-workspace", "drv_1", hash],
      ["acct", "workspace", "drv_2", hash],
      ["acct", "workspace", "drv_1", "b".repeat(64)],
    ]) {
      await show(...scope as [string, string, string, string]);
      expect(control("Restore saved reply")).toBeUndefined();
      expect(field().value).toBe("");
    }
    await show();
    await vi.waitFor(() => expect(control("Restore saved reply")).toBeDefined());
    expect(field().value).toBe("");
    await type(field(), "A newer unsaved reply");
    expect(control("Restore saved reply")?.disabled).toBe(true);
    expect(field().value).toBe("A newer unsaved reply");
    await type(field(), "");
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field().value).toBe("Only my unsent reply"));
    await press("Remove saved reply");
    await vi.waitFor(() => expect(control("Remove saved reply")).toBeUndefined());
    expect(field().value).toBe("Only my unsent reply");
    await act(() => render(null, host));
    await show();
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    expect(control("Restore saved reply")).toBeUndefined();
    expect(request).not.toHaveBeenCalled();
  });

  it("discards only the unsent reply marker when the user closes during preparation", async () => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_receipt", revision:1, contentHash:hash, body:"Original figures", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const reviewed = { ...view, replyReceipts:1 as const, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], comments:[note] };
    const device = draftDevice();
    const replace = device.compareExchange.bind(device);
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    let entered!: () => void;
    const preparing = new Promise<void>(resolve => { entered = resolve; });
    let pause = true;
    vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      if (pause && args[0].startsWith("reader.pending-replies.v1:")) {
        pause = false;
        entered();
        await hold;
      }
      return replace(...args);
    });
    const request = vi.fn(async (_account: string, method: string, _path: string, body?: unknown) =>
      method === "POST" ? { requestId:(body as { requestId:string }).requestId, reply:{ id:"sent-reply", cites:note.cites } } : reviewed);
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    const show = () => act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => ""} />, host));
    const field = () => must(host.querySelector<HTMLInputElement>('[name="reply"]'));
    const posts = () => request.mock.calls.filter(([, method]) => method === "POST");
    await show();
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    await type(field(), "Private reply to keep");
    await press("Keep reply draft");
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field().value).toBe("Private reply to keep"));
    try {
      await submit(must(field().form));
      await preparing;
      await act(() => must(host.querySelector<HTMLButtonElement>('[aria-label="Close review"]')).click());
    } finally { release(); }
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(posts()).toHaveLength(0);
    await act(() => render(null, host));
    await show();
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field().value).toBe("Private reply to keep"));
    await submit(must(field().form));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]?.[3]).toMatchObject({ body:"Private reply to keep" });
  });

  it("uses the confirmed local removal when Reader clears a sent reply draft", async () => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_receipt", revision:1, contentHash:hash, body:"Original figures", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const reviewed = { ...view, replyReceipts:1 as const, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], comments:[note] };
    const device = draftDevice();
    const get = device.get.bind(device), exchange = device.compareExchange.bind(device);
    const savedKey = "reader.saved-reply-drafts.v1:acct";
    let removed = false, extraReads = 0;
    device.get = async <T,>(key: string, workspace?: string) => {
      if (key === savedKey && removed) {
        extraReads++;
        throw new Error("Fixture cannot reread the already cleared private reply");
      }
      return get<T>(key, workspace);
    };
    vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      const result = await exchange(...args);
      if (args[0] === savedKey && args[2] === undefined && result) removed = true;
      return result;
    });
    const request = vi.fn(async (_account: string, method: string, _path: string, body?: unknown) =>
      method === "POST" ? { requestId:(body as { requestId:string }).requestId, reply:{ id:"reply-1", cites:note.cites } } : reviewed);
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => ""} />, host));
    const field = must(host.querySelector<HTMLInputElement>('[name="reply"]'));
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    await type(field, "Confirmed private reply");
    await press("Keep reply draft");
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field.value).toBe("Confirmed private reply"));
    await submit(must(field.form));
    await vi.waitFor(() => expect(host.textContent).toContain("Portal confirmed this reply"));
    expect(removed).toBe(true);
    expect(extraReads).toBe(0);
    expect(control("Retry reply cleanup")).toBeUndefined();
    expect(control("Restore saved reply")).toBeUndefined();
    expect(control("Check reply in Portal")).toBeUndefined();
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
  });

  it.each(["direct","recovered"])("keeps a confirmed Reader reply separate from local cleanup (%s)", async (confirmation) => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_receipt", revision:1, contentHash:hash, body:"Original figures", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const reviewed = { ...view, replyReceipts:1 as const, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])], comments:[note] };
    const device = draftDevice();
    const exchange = device.compareExchange.bind(device);
    let failCleanup = true;
    vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      if (failCleanup && args[0].startsWith("reader.pending-replies.v1:") && args[2] === undefined) {
        failCleanup = false;
        throw new Error("Fixture failed to delete the local reply check");
      }
      return exchange(...args);
    });
    let id = "";
    const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") {
        id = (body as { requestId:string }).requestId;
        if (confirmation === "recovered") throw new Error("Fixture dropped a successful reply");
        return { requestId:id, reply:{ id:"reply-1", cites:note.cites } };
      }
      if (path.includes("/reply-requests/")) return { requestId:id, replyId:"reply-1", commentId:note.id,revision:1,contentHash:hash,page:2 };
      return reviewed;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace="fixture"
      active={active({ view:reviewed })} selection={() => ""} />, host));
    const field = must(host.querySelector<HTMLInputElement>('[name="reply"]'));
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    await type(field, "Separate private draft");
    await press("Keep reply draft");
    await vi.waitFor(() => expect(field.value).toBe(""));
    await type(field, "Confirmed reply");
    await submit(must(field.form));
    if (confirmation === "recovered") await press("Check reply in Portal");
    await vi.waitFor(() => expect(control("Retry reply cleanup")?.disabled).toBe(false));
    expect(host.textContent).toContain("Portal confirmed this reply");
    expect(host.textContent).not.toContain("Reply not confirmed");
    expect(control("Check reply in Portal")).toBeUndefined();
    const calls = request.mock.calls.length;
    await press("Retry reply cleanup");
    await vi.waitFor(() => expect(control("Retry reply cleanup")).toBeUndefined());
    expect(request.mock.calls).toHaveLength(calls);
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field.value).toBe("Separate private draft"));
  });

  it.each(["direct", "recovered", "replaced"] as const)("uses the exact local pending-reply cleanup result without rereading (%s)", async confirmation => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_cleanup", revision:1, contentHash:hash, body:"Original figures", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const reviewed = { ...view, replyReceipts:1 as const, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1])],
      comments:[note, { ...note, id:"note_sibling", body:"Separate discussion" }] };
    const device = draftDevice();
    const get = device.get.bind(device), exchange = device.compareExchange.bind(device);
    const key = "reader.pending-replies.v1:acct", workspace = "fixture";
    const sibling = { reviewId:"drv_1", commentId:"note_sibling", revision:1, contentHash:hash, page:2,
      body:"A different private reply", requestId:"sibling-request-000001" };
    const replacement = { ...sibling, commentId:note.id, body:"A newer private reply", requestId:"replacement-request-1" };
    await exchange(key, undefined, [sibling], workspace);
    let cleared = false, readsAfterClear = 0;
    device.get = async <T,>(name: string, scope?: string) => {
      if (name === key && cleared) {
        readsAfterClear++;
        throw new Error("Fixture cannot reread the pending replies after their exact cleanup");
      }
      return get<T>(name, scope);
    };
    const writes = vi.spyOn(device, "compareExchange").mockImplementation(async (...args) => {
      const result = await exchange(...args);
      if (result && args[0] === key && Array.isArray(args[1]) && args[1].length === 2 &&
          Array.isArray(args[2]) && args[2].length === 1) cleared = true;
      return result;
    });
    let requestId = "";
    const request = vi.fn(async (_a: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") {
        requestId = (body as {requestId: string}).requestId;
        if (confirmation === "recovered") throw new Error("Fixture dropped a successful reply");
        if (confirmation === "replaced") {
          const rows: unknown = await get(key, workspace);
          expect(await exchange(key, rows, [sibling, replacement], workspace)).toBe(true);
        }
        return { requestId, reply:{ id:"reply-confirmed", cites:note.cites } };
      }
      if (path.endsWith("/reply-requests/" + requestId)) {
        return { requestId, replyId:"reply-confirmed", commentId:note.id, revision:1, contentHash:hash, page:2 };
      }
      return reviewed;
    });
    const c = new ReviewClient({ request } as unknown as PortalApi, "acct");
    await act(() => render(<ReviewPanel {...base} client={c} draftKv={device} draftWorkspace={workspace}
      active={active({ view:reviewed })} selection={() => ""} />, host));
    const row = (description: string) => must(Array.from(host.querySelectorAll<HTMLLIElement>(".notes li"))
      .find(el => el.querySelector(".note-body")?.textContent?.includes(description)));
    const original = row("Original figures");
    const field = must(original.querySelector<HTMLInputElement>("input"));
    await vi.waitFor(() => expect(field.readOnly).toBe(false));
    await type(field, "The exact confirmed reply");
    await submit(must(field.form));
    if (confirmation === "recovered") {
      const check = must(original.querySelector<HTMLButtonElement>('section[aria-label="Unconfirmed reply"] button'));
      await act(() => check.click());
    }
    await vi.waitFor(() => expect(original.textContent).toContain("Portal confirmed this reply"));
    expect(host.textContent).not.toContain("couldn't clear this device's check");
    expect(control("Retry reply cleanup")).toBeUndefined();
    expect(row("Separate discussion").textContent).toContain(sibling.body);
    expect(request.mock.calls.filter(([, method]) => method === "POST")).toHaveLength(1);
    expect(request.mock.calls.filter(([, , path]) => path.includes("/reply-requests/")))
      .toHaveLength(confirmation === "recovered" ? 1 : 0);
    if (confirmation === "replaced") {
      expect(cleared).toBe(false);
      expect(original.textContent).toContain(replacement.body);
      expect(field.readOnly).toBe(true);
      expect(await get(key, workspace)).toEqual([sibling, replacement]);
      expect(writes).toHaveBeenCalledTimes(1);
    } else {
      expect(cleared).toBe(true);
      expect(readsAfterClear).toBe(0);
      expect(original.querySelector('section[aria-label="Unconfirmed reply"]')).toBeNull();
      expect(field.readOnly).toBe(false);
      expect(await get(key, workspace)).toEqual([sibling]);
      expect(writes).toHaveBeenCalledTimes(2);
    }
  });

  it.each([false, true])("P164 checks one exact saved reply after reopening and never posts it again (replacement: %s)", async (replacement) => {
    const hash = "a".repeat(64);
    const note: Note = { id:"note_receipt", revision:1, contentHash:hash, body:"Original figures", author:meta.createdBy, createdAt:1,
      anchor:{ kind:"page", page:2, quote:null, prefix:null, suffix:null }, outdated:false,
      onLatest:{ revision:2, state:"same_page", pages:[2] },
      cites:{ revision:1, contentHash:hash, page:2, quote:null, text:"Revision 1, page 2" },
      reference:{ reviewId:"drv_1", revision:1, page:2 }, replies:[] };
    const v = { ...view, replyReceipts:1, revisions:[{ ...meta, sha256:hash }, must(view.revisions[1], "second revision")], comments:[note] };
    const device = draftDevice();
    let id = "";
    let outcome: "wrong" | "missing" | "exact" = "wrong";
    const request = vi.fn(async (_account: string, method: string, path: string, body?: unknown) => {
      if (method === "POST") {
        id = (body as { requestId?: string }).requestId ?? "";
        throw new Error("Fixture lost the successful reply");
      }
      if (path.includes("/reply-requests/")) {
        if (outcome === "missing") throw new MiniApiError("not_found", "Review reply request not found.", 404);
        return { requestId:id, replyId:"saved_reply", commentId:outcome === "wrong" ? "wrong_note" : note.id,
          revision:1, contentHash:hash, page:2, };
      }
      return v;
    });
    const show = (account = "acct", workspace = "workspace") => act(() => {
      const c = new ReviewClient({ request } as unknown as PortalApi, account);
      render(<ReviewPanel {...base} client={c} active={active({ view:v })} selection={() => ""}
        draftKv={device} draftWorkspace={workspace} />, host);
    });
    const close = () => act(() => render(null, host));
    const field = () => must(host.querySelector<HTMLInputElement>('[aria-label="Reply to Rahul"]'), "reply field");
    const postCount = () => request.mock.calls.filter(c => c[1] === "POST").length;
    await show();
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    await type(field(), "Private exact reply");
    await press("Keep reply draft");
    await vi.waitFor(() => expect(control("Restore saved reply")?.disabled).toBe(false));
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field().value).toBe("Private exact reply"));
    await submit(must(field().form, "reply form"));
    expect(id).toMatch(/^[a-f0-9-]{36}$/);
    expect(postCount()).toBe(1);
    await close();
    await show("other");
    expect(host.textContent).not.toContain("Private exact reply");
    await show("acct", "other-workspace");
    expect(host.textContent).not.toContain("Private exact reply");
    await show();
    await vi.waitFor(() => expect(host.textContent).toContain("Private exact reply"));
    expect(field().readOnly).toBe(true);
    await submit(must(field().form, "pending reply form"));
    expect(postCount()).toBe(1);
    expect(request.mock.calls.filter(c => c[2].includes("/reply-requests/"))).toHaveLength(0);
    await press("Check reply in Portal");
    await vi.waitFor(() => expect(host.textContent).toContain("didn't confirm this exact reply"));
    expect(postCount()).toBe(1);
    outcome = "missing";
    await press("Check reply in Portal");
    await vi.waitFor(() => expect(host.textContent).toContain("no record of this reply yet"));
    expect(postCount()).toBe(1);
    if (replacement) {
      const drafts = savedReplyStore(device, "acct", "workspace");
      const old = must((await drafts.list())[0], "saved original");
      await drafts.remove(old);
      const { id: _id, ...sameWords } = old;
      await drafts.keep(sameWords);
    }
    outcome = "exact";
    await press("Check reply in Portal");
    await vi.waitFor(() => expect(host.textContent).toContain("Portal confirmed this reply"));
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    await close();
    await show();
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    expect(control("Check reply in Portal")).toBeUndefined();
    if (replacement) {
      await press("Restore saved reply");
      await vi.waitFor(() => expect(field().value).toBe("Private exact reply"));
    } else {
      expect(control("Restore saved reply")).toBeUndefined();
    }
    expect(postCount()).toBe(1);
  });

  it("a selection that is not on the page's text becomes a page note and says so", async () => {
    const { c } = client();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active()} selection={() => "words from another page"} />, host); });
    expect(host.querySelector("label")?.textContent).toBe("Comment on page 2");
    expect(host.textContent).toContain("applies to the whole page");
  });

  it("a page without a text layer shows the text fallback in place of a passage", async () => {
    const { c } = client();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={active({ textLayer: false, pages: [{ page: 1, text: "", hasText: false }, { page: 2, text: "", hasText: false }] })} selection={() => ""} />, host); });
    expect(host.querySelector('[aria-label="Text of page 2"]')?.textContent).toMatch(/no text layer/);
  });

  it("waits for the text before sharing, then lists exactly what leaves", async () => {
    const { c } = client();
    const local = { name: "plan.pdf", bytes: new Uint8Array([37, 80, 68, 70]), texts: ["Intro", "Results"], title: "Plan" };
    await act(async () => { render(<ReviewPanel {...base} client={c} active={null} selection={() => ""} local={{ ...local, textReady: false }} />, host); });
    expect(host.textContent).toContain("Reading the PDF's text first");
    expect(host.querySelector("form.share")).toBeNull();
    await act(async () => { render(<ReviewPanel {...base} client={c} active={null} selection={() => ""} local={{ ...local, textReady: true }} />, host); await new Promise((r) => setTimeout(r, 0)); });
    const leaves = must(must(host.querySelector('[aria-label="What leaves this device"]'), "leaves list").textContent, "leaves text");
    expect(leaves).toContain("plan.pdf");
    expect(leaves).toContain("Not its folder, and no other file");
  });

  it("without a Portal, explains that reading still works", async () => {
    await act(async () => { render(<ReviewPanel {...base} client={null} unavailable="Reading PDFs works without either." active={null} selection={() => ""} />, host); });
    expect(host.textContent).toContain("Reading PDFs works without either.");
  });
});

describe("share a review to the selected project", () => {
  const local = { name: "fixture.pdf", bytes: new Uint8Array([37, 80, 68, 70]), texts: ["Fixture only"], title: "Review fixture", textReady: true };
  const projects = async () => [{ projectId: "alpha", label: "Alpha" }, { projectId: "beta", label: "Beta" }];
  const list = (project: string) => ({ reviews: [{ id: `review_${project}`, title: `${project} existing review`, latestRevision: 2, comments: 0, onOlderRevisions: 0 }] });
  const select = (id: string) => {
    const element = host.querySelector<HTMLSelectElement>(`#${id}`);
    if (!element) throw new Error(`Missing select ${id}`);
    return element;
  };
  const choose = (id: string, value: string) => act(async () => {
    const el = select(id);
    el.value = value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const mount = async (request: PortalApi["request"], listProjects = projects,
    scope: Pick<ReviewPanelProps, "draftWorkspace" | "isDraftScopeCurrent"> = {}) => {
    const c = new ReviewClient({ request }, "fixture");
    await act(async () => { render(<ReviewPanel {...base} client={c} active={null} selection={() => ""} local={local} projects={listProjects} {...scope} />, host); });
  };

  it.each(["Close button", "Escape"])("cannot share from the old PDF form after %s", async (action) => {
    const request = vi.fn(async (_account: string, method: string, _path: string, _body?: unknown) =>
      method === "POST" ? view : list("alpha"));
    await mount(request as unknown as PortalApi["request"]);
    await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
    const form = must(host.querySelector<HTMLFormElement>("form.share"), "share form");
    const close = must(host.querySelector<HTMLButtonElement>('[aria-label="Close review"]'), "close review");
    const submitOld = () => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const writes = () => request.mock.calls.filter(call => call[1] === "POST");
    await act(() => {
      if (action === "Escape") form.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      else close.click();
      submitOld(); submitOld();
    });
    expect(writes()).toEqual([]);
    await act(() => render(null, host));
    await mount(request as unknown as PortalApi["request"]);
    await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
    const fresh = must(host.querySelector<HTMLFormElement>("form.share"), "new share form");
    await submit(fresh);
    expect(writes()).toEqual([["fixture", "POST", "/projects/alpha/document-reviews",
      expect.objectContaining({ title: "Review fixture" })]]);
  });

  it.each(["account", "workspace"] as const)("does not upload if the sharing %s has changed before submit", async (changed) => {
    const request = vi.fn(async (_account: string, method: string, _path: string, _body?: unknown) =>
      method === "POST" ? view : list("alpha"));
    const current = { account: "fixture", workspace: "fixture/team" };
    await mount(request as unknown as PortalApi["request"], projects, {
      draftWorkspace: current.workspace,
      isDraftScopeCurrent: (account, workspace) => current.account === account && current.workspace === workspace,
    });
    await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
    const form = must(host.querySelector<HTMLFormElement>("form.share"), "share form");
    current[changed] = "different";
    await submit(form);
    expect(request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
  });

  it("clears the selected revision immediately when the project changes", async () => {
    let resolveBeta = (value: unknown) => { void value; };
    const beta = new Promise((resolve) => { resolveBeta = resolve; });
    const request = vi.fn(async (_a: string, method: string, path: string, _body?: unknown) => method === "POST" ? view : path.includes("/alpha/") ? list("alpha") : beta);
    await mount(request as unknown as PortalApi["request"]);
    try {
      await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
      await choose("share-target", "review_alpha");
      const form = must(host.querySelector<HTMLFormElement>("form.share"), "element");
      await act(() => {
        const project = select("share-project");
        project.value = "beta";
        project.dispatchEvent(new Event("change", { bubbles: true }));
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(request.mock.calls.filter(c => c[1] === "POST")).toEqual([]);
      expect(select("share-target").value).toBe("new");
      expect(select("share-target").textContent).not.toContain("alpha existing review");
      expect(host.textContent).toContain("Checking reviews in this project");
      await submit(form);
      expect(request.mock.calls.filter((c) => c[1] === "POST")).toEqual([]);
      await act(async () => { resolveBeta(list("beta")); });
      await vi.waitFor(() => expect(select("share-target").textContent).toContain("beta existing review"));
      const title = must(form.querySelector<HTMLInputElement>("#share-title"));
      await act(() => {
        title.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        title.value = "Exa";
        title.dispatchEvent(new Event("input", { bubbles: true }));
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(request.mock.calls.filter(c => c[1] === "POST")).toEqual([]);
      await act(() => {
        title.value = "Exact title";
        title.dispatchEvent(new Event("compositionend", { bubbles: true }));
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });
      expect(request.mock.calls.filter(c => c[1] === "POST")).toEqual([
        ["fixture", "POST", "/projects/beta/document-reviews", expect.objectContaining({ title: "Exact title" })],
      ]);
    } finally { resolveBeta(list("beta")); }
  });

  it("rechecks Alpha if the project picker briefly changes to Beta and back before repaint", async () => {
    const request = vi.fn(async (_a: string, method: string, path: string, _body?: unknown) =>
      method === "POST" ? view : path.includes("/alpha/") ? list("alpha") : list("beta"));
    await mount(request as unknown as PortalApi["request"]);
    await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
    await choose("share-target", "review_alpha");
    const form = must(host.querySelector<HTMLFormElement>("form.share"), "form");
    await act(() => {
      const picker = select("share-project");
      for (const chosen of ["beta", "alpha"]) {
        picker.value = chosen;
        picker.dispatchEvent(new Event("change", { bubbles: true }));
      }
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(request.mock.calls.filter(c => c[1] === "POST")).toEqual([]);
    expect(select("share-project").value).toBe("alpha");
    await vi.waitFor(() => expect(request.mock.calls.filter(c => c[2].includes("/alpha/"))).toHaveLength(2));
    await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
    expect(select("share-target").value).toBe("new");
    await submit(form);
    expect(request.mock.calls.filter(c => c[1] === "POST")).toEqual([
      ["fixture", "POST", "/projects/alpha/document-reviews", expect.objectContaining({ title: "Review fixture" })],
    ]);
  });

  it("distinguishes an unavailable project directory from a confirmed empty one", async () => {
    const request = vi.fn(async () => { throw new Error("No Portal reviews should be read without a project"); });
    let finish!: (choices: Awaited<ReturnType<typeof projects>>) => void;
    const listProjects = vi.fn<typeof projects>()
      .mockRejectedValueOnce(new Error("Fixture directory unavailable"))
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await mount(request as unknown as PortalApi["request"], listProjects);
    const form = must(host.querySelector<HTMLFormElement>("form.share"), "element");
    await vi.waitFor(() => expect(host.textContent).toContain("Could not load projects from Portal."));
    expect(host.textContent).not.toContain("No projects available for sharing.");
    const title = must(form.querySelector<HTMLInputElement>("#share-title"), "review title");
    await act(() => {
      title.value = "A title worth keeping";
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const retry = must([...form.querySelectorAll("button")].find(button => button.textContent === "Retry projects"), "Retry projects");
    await submit(form);
    await act(() => { retry.click(); });
    expect(host.textContent).toContain("Checking projects");
    expect(request).not.toHaveBeenCalled();
    await act(() => { finish([]); });
    await vi.waitFor(() => expect(host.textContent).toContain("No projects available for sharing."));
    expect(host.textContent).not.toContain("Could not load projects");
    expect(title.value).toBe("A title worth keeping");
    expect(form.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(true);
    expect(listProjects).toHaveBeenCalledTimes(2);
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { reviews: [{ id: "bad", title: "Unusable revision", latestRevision: "unknown" }] },
    { reviews: [
      { id: "duplicate", title: "Unusable revision: first review", latestRevision: 2 },
      { id: "duplicate", title: "Unusable revision: second review", latestRevision: 3 },
    ] },
  ])(
    "does not offer PDF sharing from an unreadable review list: %j", async malformed => {
      let checks = 0;
      const request = vi.fn(async (_account:string, method:string, path:string) => {
        if (method !== "GET") throw new Error("The review list retry must not save");
        expect(path).toBe("/projects/alpha/document-reviews");
        return ++checks === 1 ? malformed : {reviews:[]};
      });
      await mount(request as unknown as PortalApi["request"]);
      const form = must(host.querySelector<HTMLFormElement>("form.share"));
      const title = must(form.querySelector<HTMLInputElement>("#share-title"));
      await type(title, "Title kept through retry");
      await vi.waitFor(() => expect(host.textContent).toContain("Could not verify reviews in this project."));
      expect(form.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(true);
      expect(select("share-target").textContent).not.toContain("Unusable revision");
      await submit(form);
      expect(request.mock.calls.map(call => call[1])).toEqual(["GET"]);
      const retry = must(control("Retry reviews"));
      await act(() => { retry.click(); retry.click(); });
      await vi.waitFor(() => expect(form.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(false));
      expect(title.value).toBe("Title kept through retry");
      expect(request.mock.calls.map(call => call[1])).toEqual(["GET","GET"]);
    },
  );

  it.each([
    ["new", "beta", "created", 1, false],
    ["new", "alpha", "created", 1, true],
    ["review_alpha", "alpha", "other_review", 3, false],
    ["review_alpha", "alpha", "review_alpha", 2, false],
    ["review_alpha", "alpha", "review_alpha", 3, true],
  ] as const)("checks an exact share receipt: %s %s %s revision %s (confirmed: %s)",
    async (target, projectId, id, latestRevision, confirmed) => {
      const receipt = { ...view, review:{ ...view.review, projectId, id, latestRevision } };
      const request = vi.fn(async (_account: string, method: string) => method === "POST" ? receipt : list("alpha"));
      base.onChanged.mockClear();
      await mount(request as unknown as PortalApi["request"]);
      await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
      if (target !== "new") await choose("share-target", target);
      const form = must(host.querySelector<HTMLFormElement>("form.share"));
      await submit(form);
      expect(request.mock.calls.map(call => call[1])).toEqual(["GET", "POST"]);
      if (confirmed) expect(base.onChanged).toHaveBeenCalledExactlyOnceWith(receipt);
      else {
        expect(host.textContent).toContain("Check the selected project in Portal before trying again.");
        expect(base.onChanged).not.toHaveBeenCalled();
        expect(select("share-target").value).toBe(target);
      }
    });

  it("retries the exact project after a failed review list before allowing publication", async () => {
    let checks = 0;
    const request = vi.fn(async (_account: string, method: string, path: string, _body?: unknown) => {
      if (method === "POST") return view;
      expect(path).toBe("/projects/alpha/document-reviews");
      if (++checks === 1) throw new Error("Fixture list unavailable");
      return list("alpha");
    });
    await mount(request as unknown as PortalApi["request"]);
    const form = must(host.querySelector<HTMLFormElement>("form.share"), "element");
    await vi.waitFor(() => expect(host.textContent).toContain("Could not verify reviews in this project"));
    expect(form.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(true);
    await submit(form);
    expect(request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
    const retry = must([...form.querySelectorAll("button")].find(button => button.textContent === "Retry reviews"), "Retry reviews");
    await act(async () => { retry.click(); });
    await vi.waitFor(() => expect(select("share-target").textContent).toContain("alpha existing review"));
    expect(checks).toBe(2);
    expect(request.mock.calls.filter(call => call[1] === "POST")).toEqual([]);
    await choose("share-target", "review_alpha");
    await submit(form);
    expect(request.mock.calls.filter(call => call[1] === "POST").map(call => call[2])).toEqual(["/document-reviews/review_alpha/revisions"]);
  });

  it("ignores a late project response and revises only the matching selected review", async () => {
    let resolveAlpha = (value: unknown) => { void value; };
    const alpha = new Promise((resolve) => { resolveAlpha = resolve; });
    const request = vi.fn(async (_a: string, method: string, path: string, _body?: unknown) => method === "POST" ? view : path.includes("/alpha/") ? alpha : list("beta"));
    await mount(request as unknown as PortalApi["request"]);
    try {
      await vi.waitFor(() => expect(request).toHaveBeenCalledWith("fixture", "GET", "/projects/alpha/document-reviews"));
      await choose("share-project", "beta");
      await vi.waitFor(() => expect(select("share-target").textContent).toContain("beta existing review"));
      await act(async () => { resolveAlpha(list("alpha")); });
      expect(select("share-target").textContent).not.toContain("alpha existing review");
      await choose("share-target", "review_beta");
      await submit(must(host.querySelector<HTMLFormElement>("form.share"), "element"));
      expect(request.mock.calls.filter((c) => c[1] === "POST")).toEqual([
        ["fixture", "POST", "/document-reviews/review_beta/revisions", expect.objectContaining({ baseRevision: 2, fileName: "fixture.pdf" })],
      ]);
    } finally { resolveAlpha(list("alpha")); }
  });
});


function failOneLocalCheckClear(kv: Pick<Kv, "get" | "compareExchange">, requestId: string): Required<typeof kv> {
  const exchange = must(kv.compareExchange?.bind(kv), "fixture compare-and-swap");
  const has = (rows: unknown) => Array.isArray(rows) && rows.some(row => row?.requestId === requestId);
  let fail = true;
  return { get:kv.get.bind(kv), compareExchange:async (key,before,after,workspace) => {
    if (fail && has(before) && !has(after)) {
      fail = false;
      throw new Error("Fixture rejected one local receipt cleanup");
    }
    return exchange(key,before,after,workspace);
  } };
}

const pinnedFixture = process.env.MINI_P105_REVIEW_FIXTURE;
it.skipIf(!pinnedFixture)("P105 real Portal keeps a draft on the reviewed passage while two people change revisions", async () => {
  const f = JSON.parse(must(pinnedFixture, "pinned fixture")) as { base: string; reviewId: string; author: string; teammate: string;
    authorEmail: string; teammateEmail: string; password: string; org: string; workspace: string };
  const origin = new URL(f.base);
  expect(origin.origin).toBe(`http://127.0.0.1:${origin.port}`);
  const binary = process.env.MINI_P105_HOST;
  const digest = process.env.MINI_P105_READER_SHA256;
  // The private fixture must bundle Reader in its local catalog; unsigned first-party files are refused.
  const fixture = () => guardedHostFixture(must(binary, "binary"), "dev.mini.reader", (code, message, status) =>
    new MiniApiError(code as MiniApiError["code"], message, status));
  const authorHost = binary ? await fixture() : undefined;
  const teammateHost = binary ? await fixture() : undefined;
  type Host = Awaited<ReturnType<NonNullable<typeof authorHost>["open"]>>;
  type Context = { account: string; workspace: string; org: string };
  let authorRuntime: Host | undefined, teammateRuntime: Host | undefined;
  let authorContext: Context | undefined, teammateContext: Context | undefined;
  const verifyInstalled = async (host: Host) => {
    const app = await host.shell("GET", "/apps/dev.mini.reader");
    expect(app).toMatchObject({ id:"dev.mini.reader", firstParty:true, enabled:true });
    expect(app.sha256).toMatch(/^[a-f0-9]{64}$/);
    if (digest) expect(app.sha256).toBe(digest);
    return app.sha256 as string;
  };
  const connect = async (host: Host, email: string): Promise<Context> => {
    const { id:account } = await host.shell("POST", "/accounts", { portalUrl:origin.origin, email, password:f.password });
    const context = { account, org:f.org, workspace:`${account}/${f.workspace}` };
    await host.shell("PUT", "/contexts/active", context);
    const installed = await host.shell("POST", "/apps/install", {
      source:{ kind:"catalog", from:"local", packageId:"dev.mini.reader" }, trustFirstParty:true,
    });
    if (installed.status === "review") {
      await host.shell("POST", "/apps/install/confirm", { reviewId:installed.review.id,
        grants:installed.review.capabilities.filter((cap: { id:string; autoGranted:boolean }) =>
          !cap.autoGranted && ["storage.kv", "portal.api"].includes(cap.id)).map((cap: { id:string }) => cap.id),
      });
    }
    await verifyInstalled(host);
    return context;
  };
  try {
    if (authorHost && teammateHost) {
      authorRuntime = await authorHost.open();
      teammateRuntime = await teammateHost.open();
      authorContext = await connect(authorRuntime, f.authorEmail);
      teammateContext = await connect(teammateRuntime, f.teammateEmail);
    }
    let loseReply = false;
    let dropSend = false;
    const attempts: string[] = [];
    const posted: string[] = [];
    let portalCalls = 0;
    const http: PortalApi["request"] = async <T,>(account: string, method: string, path: string, body?: unknown): Promise<T> => {
      portalCalls++;
      if (method === "POST") {
        const request = (body as { requestId?: string }).requestId;
        expect(request).toMatch(/^[a-f0-9-]{36}$/);
        attempts.push(must(request, "request"));
        if (dropSend) throw new Error("Fixture blocked the request before it reached Portal");
      }
      const live = account === (authorContext?.account ?? "fixture-author") ? authorRuntime : teammateRuntime;
      let data: T;
      if (live) data = await live.appRequest<T>(method, `/portal/${account}${path}`, body);
      else {
        const token = account === "fixture-author" ? f.author : f.teammate;
        const response = await fetch(`${origin.origin}/portal/v1${path}`, { method, headers:{
          Authorization:`Bearer ${token}`, "Content-Type":"application/json",
        }, signal:AbortSignal.timeout(4000), ...(body === undefined ? {} : { body:JSON.stringify(body) }) });
        const value = await response.json();
        if (!response.ok) throw new MiniApiError(value.error.code, value.error.message, response.status);
        data = value;
      }
      if (method === "POST") {
        posted.push((data as { comment: { id: string } }).comment.id);
        if (loseReply) throw new Error("Fixture lost the successful reply");
      }
      return data;
    };
    const author = new ReviewClient({ request:http }, authorContext?.account ?? "fixture-author");
    const reader = new ReviewClient({ request:http }, teammateContext?.account ?? "fixture-teammate");
    const workspace = authorContext?.workspace ?? "fixture-workspace";
    let device = await authorRuntime?.appKv() ?? draftDevice();
    const restartAuthor = async () => {
      if (!authorHost || !authorRuntime) return;
      const previousPid = authorRuntime.pid;
      const previousDigest = await verifyInstalled(authorRuntime);
      authorRuntime = await authorHost.restart();
      expect(authorRuntime.pid).not.toBe(previousPid);
      expect((await authorRuntime.shell("GET", "/contexts")).active).toMatchObject(must(authorContext, "author context"));
      expect(await verifyInstalled(authorRuntime)).toBe(previousDigest);
      device = await authorRuntime.appKv();
    };
    const saved = await author.view(f.reviewId);
    const first = await author.revision(f.reviewId, 1);
    const next = await author.revision(f.reviewId, 2);
    const display = (copy: RevisionPages, page:number, selection:string) => act(async () => {
      render(<ReviewPanel {...base} page={page} client={author} active={active({
        view:saved, revision:copy.revision.revision, pages:copy.pages, textLayer:copy.textLayer,
      })} selection={() => selection} draftKv={device} draftWorkspace={workspace} />, host);
    });

    await display(first, 2, "two percent");
    await type(must(host.querySelector("textarea")), "Which version measured this?");
    await display(first, 1, "Release plan");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    await display(next, 1, "two percent");
    expect(must(host.querySelector("textarea")).value).toBe("");
    expect((await reader.view(f.reviewId)).comments).toEqual([]);
    await display(first, 2, "after the fix");
    expect(host.querySelector(".note-quote")?.textContent).toBe("“two percent”");
    await press("Keep draft on device");
    await vi.waitFor(() => expect(control("Restore saved draft")).toBeDefined());
    await act(async () => render(null, host));
    await restartAuthor();
    const pendingDrafts = await reviewDraftStore(device, author.account, workspace).list();
    expect(pendingDrafts).toMatchObject([{ state:"saved", hash:first.revision.sha256, draft:{ body:"Which version measured this?" } }]);
    if (teammateRuntime && teammateContext) {
      const peerStorage = reviewDraftStore(await teammateRuntime.appKv(), teammateContext.account, teammateContext.workspace);
      expect(await peerStorage.list()).toEqual([]);
    }
    await display(first, 2, "after the fix");
    await press("Restore saved draft");
    await vi.waitFor(() => expect(must(host.querySelector("textarea")).value).toBe("Which version measured this?"));
    expect((await reader.view(f.reviewId)).comments).toEqual([]);
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    await vi.waitFor(async () => expect((await reader.view(f.reviewId)).comments).toMatchObject([{
      revision:1, contentHash:first.revision.sha256, anchor:{ page:2, quote:"two percent" },
      body:"Which version measured this?", onLatest:{ revision:2, state:"moved", pages:[1] },
    }]));
    await vi.waitFor(() => {
      const field = must(host.querySelector("textarea"));
      expect(field.value).toBe("");
      expect(field.readOnly).toBe(false);
      expect(host.querySelector('[aria-label="Saved review draft"]')).toBeNull();
    });

    // The first comment was acknowledged. For a separate draft, lose the reply only after Portal stores it.
    const secondBeforeEdit = "A separate note.";
    const second = "Which version measured this?";
    await display(first, 2, "two percent");
    await type(must(host.querySelector("textarea")), secondBeforeEdit);
    await press("Keep draft on device");
    await press("Restore saved draft");
    await vi.waitFor(() => expect(must(host.querySelector("textarea")).value).toBe(secondBeforeEdit));
    await type(must(host.querySelector("textarea")), second);
    loseReply = true;
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    await vi.waitFor(() => expect(host.textContent).toContain("A send was not confirmed"));
    expect(attempts).toHaveLength(2);
    expect(posted).toHaveLength(2);
    expect(host.querySelector("details p")?.textContent).toBe(second);
    await act(async () => render(null, host));
    await restartAuthor();
    expect(await reviewDraftStore(device, author.account, workspace).list())
      .toMatchObject([{ state:"pending", draft:{ body:second } }]);
    await display(first, 2, "two percent");
    await vi.waitFor(() => expect(host.textContent).toContain("A send was not confirmed"));
    expect(control("Restore saved draft")).toBeUndefined();
    expect(must(host.querySelector("textarea")).value).toBe("");
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    expect(attempts).toHaveLength(2);
    expect(posted).toHaveLength(2);
    const secondRequest = must(attempts[1], "second attempt");
    expect((await author.checkComment(f.reviewId, secondRequest)).commentId).toBe(posted[1]);
    expect(posted[1]).not.toBe(posted[0]);
    await press("Check Portal");
    await vi.waitFor(() => {
      expect(host.textContent).toContain("Portal confirmed this comment");
      expect(must(host.querySelector("textarea")).readOnly).toBe(false);
    });
    expect(await reviewDraftStore(device, author.account, workspace).list()).toEqual([]);
    expect(attempts).toHaveLength(2);

    // Identical author, body, page and quote again, but this request never reaches Portal.
    await type(must(host.querySelector("textarea")), second);
    await press("Keep draft on device");
    await press("Restore saved draft");
    await vi.waitFor(() => expect(must(host.querySelector("textarea")).value).toBe(second));
    dropSend = true;
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    await vi.waitFor(() => expect(host.textContent).toContain("A send was not confirmed"));
    expect(attempts).toHaveLength(3);
    expect(new Set(attempts).size).toBe(3);
    expect(posted).toHaveLength(2);
    await act(async () => render(null, host));
    await restartAuthor();
    await display(first, 2, "two percent");
    await press("Check Portal");
    await vi.waitFor(() => expect(host.textContent).toContain("Portal has no record of this send yet"));
    expect(host.textContent).not.toContain("Portal confirmed this comment");
    expect(control("Restore saved draft")).toBeUndefined();
    expect((await reviewDraftStore(device, author.account, workspace).list())[0]?.requestId).toBe(attempts[2]);
    expect(attempts).toHaveLength(3);
    const notes = (await reader.view(f.reviewId)).comments;
    expect(notes).toHaveLength(2);
    expect(notes.map(n => n.id).sort()).toEqual([...posted].sort());
    expect(notes.every(n => n.body === second && n.revision === 1 && n.anchor.page === 2 && n.anchor.quote === "two percent")).toBe(true);

    // The normal path, without Keep or Restore, now uses the same exact read-only recovery.
    dropSend = false;
    const ordinary = "Ordinary comment with an uncertain reply";
    await display(next, 1, "two percent");
    await type(must(host.querySelector("textarea")), ordinary);
    await submit(must(host.querySelector<HTMLFormElement>(".note-form")));
    await vi.waitFor(() => expect(host.textContent).toContain("A send was not confirmed"));
    expect(attempts).toHaveLength(4);
    expect(posted).toHaveLength(3);
    const normalRequest = must(attempts[3], "ordinary comment request ID");
    const normalNote = must(posted[2], "ordinary comment Portal ID");
    await act(async () => render(null, host));
    await restartAuthor();
    device = failOneLocalCheckClear(device, normalRequest);
    await display(next, 1, "two percent");
    await vi.waitFor(() => expect(host.textContent).toContain("A send was not confirmed"));
    await press("Check Portal");
    await vi.waitFor(() => expect(control("Retry local cleanup")?.disabled).toBe(false));
    expect(host.textContent).toContain("Portal confirmed this comment");
    expect(host.textContent).not.toContain("A send was not confirmed");
    const callsBeforeLocalRetry = portalCalls;
    await press("Retry local cleanup");
    await vi.waitFor(() => expect(control("Retry local cleanup")).toBeUndefined());
    expect(portalCalls).toBe(callsBeforeLocalRetry);
    expect((await author.checkComment(f.reviewId, normalRequest)).commentId).toBe(normalNote);
    expect(attempts).toHaveLength(4);
    const remaining = await reviewDraftStore(device, author.account, workspace).list();
    expect(remaining).toMatchObject([{ requestId:attempts[2], state:"pending" }]);
    const teammateNotes = (await reader.view(f.reviewId)).comments;
    expect(teammateNotes).toHaveLength(3);
    expect(teammateNotes.find(n => n.id === normalNote)).toMatchObject({
      body:ordinary, revision:2, contentHash:next.revision.sha256, anchor:{ page:1, quote:"two percent" },
    });
  } finally {
    await Promise.all([authorHost?.close(), teammateHost?.close()]);
  }
}, 35_000);

const replyFixture = process.env.MINI_P164_REPLY_FIXTURE;
it.skipIf(!replyFixture)("P164 real Portal confirms a lost reply on its original thread after Reader reopens", async () => {
  const f = JSON.parse(must(replyFixture, "reply fixture")) as {
    base: string; reviewId: string; parentId: string; author: string; authorId: string; teammate: string;
    authorEmail: string; teammateEmail: string; password: string; org: string; workspace: string;
  };
  const origin = new URL(f.base);
  expect(origin.origin).toBe(`http://127.0.0.1:${origin.port}`);
  const binary = process.env.MINI_P164_HOST;
  const checksum = process.env.MINI_P164_READER_SHA256;
  if (binary || checksum) {
    expect(binary).toBeTruthy();
    expect(checksum).toMatch(/^[a-f0-9]{64}$/);
  }
  const fixture = () => guardedHostFixture(must(binary, "fixture Host"), "dev.mini.reader", (code, message, status) =>
    new MiniApiError(code as MiniApiError["code"], message, status));
  type Host = Awaited<ReturnType<Awaited<ReturnType<typeof fixture>>["open"]>>;
  const authorHost = binary ? await fixture() : undefined;
  let teammateHost: typeof authorHost;
  type Participant = { runtime: Host; account: string; workspace: string };
  async function verify(runtime: Host) {
    expect(await runtime.shell("GET", "/models/providers")).toEqual([]);
    expect(await runtime.shell("GET", "/apps/dev.mini.reader")).toMatchObject({
      id:"dev.mini.reader", firstParty:true, enabled:true, sha256:checksum,
    });
  }
  async function connect(runtime: Host, email: string): Promise<Participant> {
    const { id:account } = await runtime.shell("POST", "/accounts", { portalUrl:origin.origin, email, password:f.password });
    const workspace = `${account}/${f.workspace}`;
    await runtime.shell("PUT", "/contexts/active", { account, workspace, org:f.org });
    const install = await runtime.shell("POST", "/apps/install", {
      source:{ kind:"catalog", from:"local", packageId:"dev.mini.reader" },
    });
    if (install.status === "review") {
      await runtime.shell("POST", "/apps/install/confirm", { reviewId:install.review.id, grants:["storage.kv", "portal.api"] });
    }
    await verify(runtime);
    return { runtime, account, workspace };
  }
  let authorDevice: Participant | undefined;
  let teammateDevice: Participant | undefined;
  async function restartAuthor() {
    if (!authorDevice || !authorHost) return;
    const pid = authorDevice.runtime.pid;
    const runtime = await authorHost.restart();
    expect(runtime.pid).not.toBe(pid);
    await verify(runtime);
    expect((await runtime.shell("GET", "/contexts")).active).toMatchObject({
      account:authorDevice.account, workspace:authorDevice.workspace,
    });
    authorDevice.runtime = runtime;
  }

  const attempts: string[] = [];
  const checks: string[] = [];
  let loseReply = true;
  let portalCalls = 0;
  const request: PortalApi["request"] = async <T,>(account: string, method: string, path: string, body?: unknown): Promise<T> => {
    portalCalls++;
    const isAuthor = account === (authorDevice?.account ?? "author");
    if (!isAuthor && account !== (teammateDevice?.account ?? "teammate")) throw new Error("Unexpected fixture account");
    const token = isAuthor ? f.author : f.teammate;
    const participant = isAuthor ? authorDevice : teammateDevice;
    if (method === "POST") {
      expect(path).toBe(`/document-reviews/${f.reviewId}/comments/${f.parentId}/replies`);
      const id = must((body as { requestId?: string }).requestId, "reply request ID");
      expect(id).toMatch(/^[a-f0-9-]{36}$/);
      attempts.push(id);
    }
    if (path.includes("/reply-requests/")) checks.push(path);
    let data: T;
    if (participant) data = await participant.runtime.appRequest<T>(method, `/portal/${account}${path}`, body);
    else {
      const response = await fetch(`${origin.origin}/portal/v1${path}`, { method, headers:{
        Authorization:`Bearer ${token}`, "Content-Type":"application/json",
      }, signal:AbortSignal.timeout(4000), ...(body === undefined ? {} : { body:JSON.stringify(body) }) });
      const value = await response.json();
      if (!response.ok) throw new MiniApiError(value.error.code, value.error.message, response.status);
      data = value;
    }
    if (method === "POST" && loseReply) {
      loseReply = false;
      throw new Error("Fixture dropped the response after Portal saved it");
    }
    return data;
  };
  try {
    if (authorHost) {
      teammateHost = await fixture();
      authorDevice = await connect(await authorHost.open(), f.authorEmail);
      teammateDevice = await connect(await teammateHost.open(), f.teammateEmail);
    }
    const author = new ReviewClient({ request }, authorDevice?.account ?? "author");
    const teammate = new ReviewClient({ request }, teammateDevice?.account ?? "teammate");
    const device = draftDevice();
    const display = async (client: ReviewClient, revision: number, failRequest?: string) => {
      const [v, copy] = await Promise.all([client.view(f.reviewId), client.revision(f.reviewId, revision)]);
      expect(v.replyReceipts).toBe(1);
      const current = client === author ? authorDevice : teammateDevice;
      const local = current ? await current.runtime.appKv() : device;
      const kv = failRequest ? failOneLocalCheckClear(local, failRequest) : local;
      await act(() => render(<ReviewPanel {...base} client={client} page={revision === 1 ? 2 : 1}
        active={active({ view:v, revision, pages:copy.pages, textLayer:copy.textLayer })}
        selection={() => ""} draftKv={kv} draftWorkspace={current?.workspace ?? "fixture-workspace"} />, host));
    };
    const field = () => must(host.querySelector<HTMLInputElement>(".note input"), "reply field");
    const thread = async () => must((await teammate.view(f.reviewId)).comments.find(n => n.id === f.parentId), "original review thread");
    await display(author, 1);
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    const body = "Confirmed the figures in the reviewed revision.";
    await type(field(), body);
    await press("Keep reply draft");
    await vi.waitFor(() => expect(control("Restore saved reply")?.disabled).toBe(false));
    expect((await thread()).replies).toEqual([]);
    expect(attempts).toHaveLength(0);
    await act(() => render(null, host));
    await restartAuthor();
    await display(teammate, 2);
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    expect(control("Restore saved reply")).toBeUndefined();
    expect(field().value).toBe("");

    await display(author, 2);
    await vi.waitFor(() => expect(control("Restore saved reply")?.disabled).toBe(false));
    await press("Restore saved reply");
    await vi.waitFor(() => expect(field().value).toBe(body));
    expect(attempts).toHaveLength(0);
    expect((await thread()).replies).toEqual([]);
    await submit(must(field().form, "reply form"));
    await vi.waitFor(() => expect(control("Check reply in Portal")?.disabled).toBe(false));
    const original = await author.revision(f.reviewId, 1);
    const first = await thread();
    expect(first.replies).toMatchObject([{ body, author:{id:f.authorId}, cites:{
      revision:1, contentHash:original.revision.sha256, page:2, quote:"two percent",
    } }]);
    await act(() => render(null, host));
    await restartAuthor();
    await display(teammate, 2);
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    expect(control("Check reply in Portal")).toBeUndefined();
    await display(author, 2, must(attempts[0], "confirmed reply request ID"));
    await press("Check reply in Portal");
    await vi.waitFor(() => expect(control("Retry reply cleanup")?.disabled).toBe(false));
    expect(host.textContent).toContain("Portal confirmed this reply");
    expect(host.textContent).not.toContain("Reply not confirmed");
    const callsBeforeLocalRetry = portalCalls;
    await press("Retry reply cleanup");
    await vi.waitFor(() => expect(control("Retry reply cleanup")).toBeUndefined());
    expect(portalCalls).toBe(callsBeforeLocalRetry);
    expect(attempts).toHaveLength(1);
    expect(checks).toEqual([`/document-reviews/${f.reviewId}/reply-requests/${attempts[0]}`]);
    expect((await thread()).replies.map(r => r.id)).toEqual(first.replies.map(r => r.id));
    await act(() => render(null, host));
    await display(author, 2);
    await vi.waitFor(() => expect(field().readOnly).toBe(false));
    expect(control("Check reply in Portal")).toBeUndefined();
    expect(control("Restore saved reply")).toBeUndefined();
    expect(attempts).toHaveLength(1);
  } finally {
    await Promise.all([authorHost?.close(), teammateHost?.close()]);
  }
}, 35_000);
