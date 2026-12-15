// @vitest-environment happy-dom
// The review notes list on its own, and the Changes pane sending a queue through a stand-in controller.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";
import type { LineComment } from "../src/ui/changes";
import { ReviewNotes } from "../src/ui/ReviewNotesList";
import { addNote, editNote, markSent, reviewNoteQueues, snapshotOf, type ReviewNote } from "../src/ui/reviewNotes";

const must = <T,>(value: T | null | undefined, what = "element"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const comment = (over: Partial<LineComment> = {}): LineComment => ({ repo: "/fixture-repo", path: "src/a.ts", side: "new", line: 2, excerpt: "const a = 1;", patchHash: "h1", text: "Check this", ...over });
const queue = (...comments: Partial<LineComment>[]): ReviewNote[] =>
  comments.reduce<ReviewNote[]>((notes, over, i) => addNote(notes, comment(over), "unstaged", 100 + i, `n${i + 1}`), []);
const sentFirst = (notes: ReviewNote[]) => markSent(notes, snapshotOf(notes.slice(0, 1)), 500);

let root: HTMLElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  reviewNoteQueues.reset();
});

const buttons = () => [...root.querySelectorAll("button")];
const byText = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
const byLabel = (label: string) => root.querySelector<HTMLElement>(`[aria-label="${label}"]`);
const click = async (el: Element | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); await Promise.resolve(); }); };
const type = async (label: string, value: string) => {
  await act(() => { const t = byLabel(label) as HTMLTextAreaElement; t.value = value; t.dispatchEvent(new Event("input", { bubbles: true })); });
};

describe("the review notes list", () => {
  const handlers = () => ({ onEdit: vi.fn(() => true), onRemove: vi.fn(), onSend: vi.fn(), onClearSent: vi.fn(), onClearUnsent: vi.fn() });
  const show = async (notes: ReviewNote[], over: { sendDisabled?: boolean; running?: boolean } = {}) => {
    const h = handlers();
    await act(() => render(<ReviewNotes notes={notes} sendDisabled={!!over.sendDisabled} running={!!over.running} {...h} />, root));
    return h;
  };

  it("focuses the exact comment editor and returns to its edit button on Cancel", async () => {
    const h = await show(queue({}, { line: 8, text: "Second comment" }));
    const edit = must(byLabel("Edit comment on src/a.ts line 8"));
    edit.focus();
    await click(edit);
    const field = byLabel("Edit comment");
    expect(document.activeElement).toBe(field);
    await type("Edit comment", "Unsaved change");
    expect(document.activeElement).toBe(field);
    const cancel = must(byText("Cancel"));
    cancel.focus();
    await click(cancel);
    expect(document.activeElement).toBe(edit);
    expect(h.onEdit).not.toHaveBeenCalled();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  it("does not reclaim focus when it moves outside an inline comment", async () => {
    await show(queue({}));
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      const edit = must(byLabel("Edit comment on src/a.ts line 2"));
      await act(() => { edit.focus(); edit.click(); outside.focus(); });
      expect(document.activeElement).toBe(outside);
      const cancel = must(byText("Cancel"));
      await act(() => { cancel.focus(); cancel.click(); outside.focus(); });
      expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); }
  });

  it("keeps focus in an open note after an unaccepted Save", async () => {
    const h = await show(queue({}));
    h.onEdit.mockReturnValue(false);
    await click(byLabel("Edit comment on src/a.ts line 2"));
    const editor = byLabel("Edit comment") as HTMLTextAreaElement;
    await type("Edit comment", "Unaccepted fixture wording");
    const save = must(byText("Save"));
    save.focus();
    await click(save);
    expect(document.activeElement).toBe(save);
    expect(byLabel("Edit comment")).toBe(editor);
    expect(editor.value).toBe("Unaccepted fixture wording");
    expect(h.onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "n1" }), "Unaccepted fixture wording");
    expect(h.onSend).not.toHaveBeenCalled();
  });

  it("renders nothing for an empty queue", async () => {
    await show([]);
    expect(root.innerHTML).toBe("");
  });

  it("summarises one file's unsent notes and sends or cancels them all", async () => {
    const h = await show(queue({}, { line: 5, text: "And this" }));
    expect(root.querySelector('[role="status"]')?.textContent).toBe("2 pending comments");
    expect(byLabel("Review notes")).toBeTruthy();
    expect(buttons().some((b) => b.textContent?.includes("for this file"))).toBe(false);
    expect(byText("Clear sent")).toBeUndefined();
    await click(byText("Send 2 comments to agent"));
    expect(h.onSend).toHaveBeenCalledTimes(1);
    expect(h.onSend.mock.calls[0]).toEqual([]);
    await click(byText("Cancel comments"));
    expect(h.onClearUnsent).toHaveBeenCalledTimes(1);
  });

  it("groups by file in first-appearance order and sends one file's notes", async () => {
    const h = await show(queue({}, { path: "b.ts" }, { line: 9, text: "Later in a" }));
    expect([...root.querySelectorAll("bdi")].map((e) => e.textContent)).toEqual(["src/a.ts", "b.ts"]);
    expect(byLabel("Send 2 comments on src/a.ts to agent")?.textContent).toBe("Send 2 for this file");
    await click(byLabel("Send 1 comments on b.ts to agent"));
    expect(h.onSend).toHaveBeenCalledWith("b.ts");
    expect(byText("Send 3 comments to agent")).toBeTruthy();
  });

  it("shows a sent note as sent, outside the pending count, and clears sent notes", async () => {
    const h = await show(sentFirst(queue({}, { path: "b.ts" })));
    expect(root.querySelector('[role="status"]')?.textContent).toBe("1 pending comments · 1 sent");
    expect(root.querySelectorAll(".ag-note")[0]?.textContent).toContain("Sent");
    expect(root.querySelectorAll(".ag-note")[1]?.textContent).not.toContain("Sent");
    // One file has unsent notes, so the whole-queue send is the only one.
    expect(buttons().some((b) => b.textContent?.includes("for this file"))).toBe(false);
    await click(byText("Clear sent"));
    expect(h.onClearSent).toHaveBeenCalledTimes(1);
  });

  it("offers only clearing when every note is sent", async () => {
    const notes = queue({});
    await show(markSent(notes, snapshotOf(notes), 500));
    expect(root.querySelector('[role="status"]')?.textContent).toBe("1 sent");
    expect(buttons().some((b) => /^Send /.test(b.textContent ?? ""))).toBe(false);
    expect(byText("Cancel comments")).toBeUndefined();
    expect(byText("Clear sent")).toBeTruthy();
  });

  it("edits one note: Save is off for unchanged or blank text, Cancel changes nothing", async () => {
    const h = await show(queue({}));
    await click(byLabel("Edit comment on src/a.ts line 2"));
    expect((byLabel("Edit comment") as HTMLTextAreaElement).value).toBe("Check this");
    expect((byText("Save") as HTMLButtonElement).disabled).toBe(true);
    await type("Edit comment", "   ");
    expect((byText("Save") as HTMLButtonElement).disabled).toBe(true);
    await type("Edit comment", " Check this ");
    expect((byText("Save") as HTMLButtonElement).disabled).toBe(true);
    await type("Edit comment", "  new text ");
    await click(byText("Save"));
    expect(h.onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: "n1", text: "Check this" }), "new text");
    expect(byLabel("Edit comment")).toBeNull();
    await click(byLabel("Edit comment on src/a.ts line 2"));
    await type("Edit comment", "discarded");
    await click(byText("Cancel"));
    expect(h.onEdit).toHaveBeenCalledTimes(1);
    expect(byLabel("Edit comment")).toBeNull();
  });

  it.each(["src/a.ts", "b.ts"])("keeps unsaved review text when Edit on %s is pressed again", async path => {
    const h = await show(queue({}, { path: "b.ts", text: "Another comment" }));
    await click(byLabel("Edit comment on src/a.ts line 2"));
    const edit = byLabel("Edit comment") as HTMLTextAreaElement;
    const editButton = byLabel(`Edit comment on ${path} line 2`) as HTMLButtonElement;
    await act(() => {
      edit.value = "Keep the test command in this comment";
      edit.dispatchEvent(new Event("input", { bubbles: true }));
      editButton.click(); // Use the old enabled button before repaint.
    });
    expect((byLabel("Edit comment") as HTMLTextAreaElement)?.value).toBe("Keep the test command in this comment");
    expect(editButton.disabled).toBe(true);
    expect(root.textContent).toContain("Save or cancel this edit before opening another comment.");
    expect(h.onEdit).not.toHaveBeenCalled();
    expect(h.onSend).not.toHaveBeenCalled();

    if (path === "src/a.ts") {
      await click(byText("Save"));
      expect(h.onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "n1", text: "Check this" }), "Keep the test command in this comment");
    } else {
      await click(byText("Cancel"));
      expect(h.onEdit).not.toHaveBeenCalled();
    }
    await click(byLabel("Edit comment on b.ts line 2"));
    expect((byLabel("Edit comment") as HTMLTextAreaElement)?.value).toBe("Another comment");
  });

  it("does not save unfinished IME text and saves the final comment once", async () => {
    const h = await show(queue({}));
    await click(byLabel("Edit comment on src/a.ts line 2"));
    const input = byLabel("Edit comment") as HTMLTextAreaElement;
    const event = (name: string) => new Event(name, { bubbles: true });
    await act(() => { input.dispatchEvent(event("compositionstart")); });
    await type("Edit comment", "kan");
    const save = byText("Save");
    if (!save) throw new Error("Expected Save");
    await act(() => save.click());
    expect(h.onEdit).not.toHaveBeenCalled();
    await act(() => { input.value = "確認"; input.dispatchEvent(event("compositionend")); });
    await click(byText("Save"));
    expect(h.onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "n1", text: "Check this" }), "確認");
  });

  it("does not save a dismissed comment edit and saves a fresh edit only once", async () => {
    const h = await show(queue({}));
    await click(byLabel("Edit comment on src/a.ts line 2"));
    await type("Edit comment", "discard this edit");
    const stale = byText("Save");
    const cancel = byText("Cancel");
    if (!stale || !cancel) throw new Error("Expected Save and Cancel on the first edit");
    await act(() => { cancel.click(); stale.click(); });
    expect(h.onEdit).not.toHaveBeenCalled();
    await click(byLabel("Edit comment on src/a.ts line 2"));
    await type("Edit comment", "keep this edit");
    const save = byText("Save");
    if (!save) throw new Error("Expected Save on the fresh edit");
    await act(() => { save.click(); save.click(); });
    expect(h.onEdit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: "n1", text: "Check this" }), "keep this edit");
  });

  it("deletes a note, naming an old line as old", async () => {
    const h = await show(queue({ side: "old", line: 7 }));
    expect(root.querySelector(".ag-note")?.textContent).toContain("old line 7");
    await click(byLabel("Delete comment on src/a.ts old line 7"));
    expect(h.onRemove).toHaveBeenCalledWith("n1");
  });

  it.each(["typing", "composition"] as const)("does not delete the exact comment with a local edit during %s", async mode => {
    const h = await show(queue({}, { line: 8, text: "Unrelated saved comment" }));
    await click(byLabel("Edit comment on src/a.ts line 2"));
    const editor = byLabel("Edit comment") as HTMLTextAreaElement;
    const deleting = byLabel("Delete comment on src/a.ts line 2") as HTMLButtonElement;
    const other = byLabel("Delete comment on src/a.ts line 8") as HTMLButtonElement;
    const draft = mode === "typing" ? "Keep my exact unsent wording" : editor.value;
    expect(deleting.disabled).toBe(false);
    await act(() => {
      if (mode === "typing") {
        editor.value = draft;
        editor.dispatchEvent(new Event("input", { bubbles: true }));
      } else editor.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      deleting.click();
    });
    expect(h.onRemove).not.toHaveBeenCalled();
    expect(deleting.disabled).toBe(true);
    expect(byLabel("Edit comment")).toBe(editor);
    expect(editor.value).toBe(draft);
    expect(other.disabled).toBe(false);
    await click(other);
    expect(h.onRemove.mock.calls).toEqual([["n2"]]);
    if (mode === "composition") {
      await act(() => { editor.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    }
    await click(byText("Cancel"));
    expect(deleting.disabled).toBe(false);
    await click(deleting);
    expect(h.onRemove.mock.calls).toEqual([["n2"], ["n1"]]);
    expect(h.onEdit).not.toHaveBeenCalled();
    expect(h.onSend).not.toHaveBeenCalled();
  });

  it("turns sending off while busy, saying why during a run, and leaves editing and deleting on", async () => {
    await show(queue({}, { path: "b.ts" }), { sendDisabled: true, running: true });
    expect((byText("Send 2 comments to agent") as HTMLButtonElement).disabled).toBe(true);
    expect((byLabel("Send 1 comments on b.ts to agent") as HTMLButtonElement).disabled).toBe(true);
    expect(root.textContent).toContain("Wait for the run to finish before sending.");
    expect((byLabel("Edit comment on b.ts line 2") as HTMLButtonElement).disabled).toBe(false);
    expect((byLabel("Delete comment on b.ts line 2") as HTMLButtonElement).disabled).toBe(false);
    expect((byText("Cancel comments") as HTMLButtonElement).disabled).toBe(false);
    await show(queue({}), { sendDisabled: true });
    expect(root.textContent).not.toContain("Wait for the run");
  });

  it("quotes the line in a blockquote and counts a stale unsent note", async () => {
    await show(queue({ excerpt: "  indented();" }).map((n) => ({ ...n, stale: true })));
    expect(root.querySelector("blockquote.ag-note-quote")?.textContent).toBe("  indented();");
    expect(root.querySelector(".ag-note")?.textContent).toContain("Stale");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("1 pending comments · 1 stale");
  });
});

describe("sending the queue from the Changes pane", () => {
  const repo = "/fixture-repo";
  const key = reviewNoteQueues.key("chat-1", repo);
  type Pin = { kind: string; label: string; content: string };
  const settled = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
  function pane(pinned: { content: string }[] = []) {
    const conv = { id: "chat-1", pinnedContext: pinned.map((p, i) => ({ id: `old${i}`, kind: "text", label: "Old", addedAt: 0, ...p })) };
    const state = { conv, sessions: {}, runs: {} } as unknown as UiState;
    const patches: [string, string][] = [];
    const pinContext = vi.fn(async (item: Pin) => { conv.pinnedContext.push({ id: `new${conv.pinnedContext.length}`, addedAt: 1, ...item }); });
    const c = {
      state,
      gitRepo: () => ({ repo }),
      gitChanges: async () => ({ status: { repo, branch: "fixture", ahead: 0, behind: 0, files: [] }, diff: { files: [], patch: null } }),
      gitPatch: async (scope: string, path: string) => { patches.push([scope, path]); return { patchHash: "h1" }; },
      pinContext,
    } as unknown as Controller;
    return { c, state, conv, patches, pinContext };
  }
  const open = async (p: ReturnType<typeof pane>) => {
    await act(async () => render(<ChangesPane c={p.c} s={p.state} />, root));
    // The first load is over when sending is on.
    await vi.waitFor(() => expect(buttons().find((b) => /^Send \d+ comments to agent$/.test(b.textContent ?? ""))?.disabled).toBe(false));
  };
  const status = () => byLabel("Review notes")?.querySelector('[role="status"]')?.textContent;

  it.each([
    ["pending", "typing"], ["pending", "composing"],
    ["sent", "typing"], ["sent", "composing"],
  ] as const)("keeps the %s comment draft while %s when a bulk clear is pressed", async (group, editing) => {
    const before = sentFirst(queue({ text: "Sent original" }, { line: 8, text: "Pending original" }));
    reviewNoteQueues.update(key, () => before);
    const p = pane();
    await open(p);
    const isPending = group === "pending";
    const line = isPending ? 8 : 2;
    const noteId = isPending ? "n2" : "n1";
    const ownClear = isPending ? "Cancel comments" : "Clear sent";
    const otherClear = isPending ? "Clear sent" : "Cancel comments";
    await click(byLabel(`Edit comment on src/a.ts line ${line}`));
    const input = byLabel("Edit comment") as HTMLTextAreaElement;
    const original = input.value;
    const words = editing === "typing" ? "Keep this exact private draft" : original;
    const oldClear = must(byText(ownClear));
    expect(oldClear.disabled).toBe(false);
    await act(() => {
      if (editing === "composing") {
        input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      } else {
        input.value = words;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      oldClear.click();
    });
    expect(reviewNoteQueues.get(key)).toEqual(before);
    expect(byLabel("Edit comment")).toBe(input);
    expect(input.value).toBe(words);
    expect(byText(ownClear)?.disabled).toBe(true);
    expect(root.textContent).toContain("Save or cancel your edit before clearing these comments.");

    await click(byText(otherClear));
    expect(reviewNoteQueues.get(key).map(n => n.id)).toEqual([noteId]);
    expect(byLabel("Edit comment")).toBe(input);
    expect(input.value).toBe(words);
    await click(byText("Cancel"));
    expect(byLabel("Edit comment")).toBeNull();
    await click(byText(ownClear));
    expect(reviewNoteQueues.get(key)).toEqual([]);
    expect(p.pinContext).not.toHaveBeenCalled();
  });

  it.each([
    ["refresh", "all comments"], ["refresh", "this file"],
    ["scope switch", "all comments"], ["scope switch", "this file"],
  ] as const)("does not send review notes from old paint after a %s: %s", async (change, target) => {
    const byFile = target === "this file";
    reviewNoteQueues.update(key, () => queue({ text: "Confirm the reviewed fixture" }, ...(byFile ? [{ path: "b.ts", text: "Leave the second file pending" }] : [])));
    const p = pane();
    await open(p);
    const read = p.c.gitPatch.bind(p.c);
    const updated: Awaited<ReturnType<Controller["gitPatch"]>> = {
      patchHash: "h2", files: [], patch: null, truncated: false, additions: 0, deletions: 0, staged: false, base: null,
    };
    let finish!: (patch: typeof updated) => void;
    const pending = new Promise<typeof updated>((resolve) => { finish = resolve; });
    const check = vi.spyOn(p.c, "gitPatch").mockImplementation((scope, path, dest) =>
      path === "src/a.ts" ? pending : read(scope, path, dest));
    const trigger = must(change === "refresh" ? byLabel("Refresh changes") : byText("Staged"));
    const send = () => byFile ? byLabel("Send 1 comments on src/a.ts to agent") : byText("Send 1 comments to agent");
    try {
      const old = must(send()) as HTMLButtonElement;
      expect(old.disabled).toBe(false);
      await act(() => { trigger.click(); old.click(); });
      expect(p.pinContext, "old Send must not pin while the new diff is unchecked").not.toHaveBeenCalled();
      expect(reviewNoteQueues.get(key)[0]?.sentAt).toBeUndefined();
      await vi.waitFor(() => expect(check.mock.calls.some(([, path]) => path === "src/a.ts")).toBe(true));
      expect((send() as HTMLButtonElement | undefined)?.disabled).toBe(true);

      await act(async () => { finish(updated); await pending; });
      await vi.waitFor(() => expect((send() as HTMLButtonElement | undefined)?.disabled).toBe(false));
      expect(status()).toContain("1 stale");
      expect(p.pinContext).not.toHaveBeenCalled();
      await click(send());
      await settled();
      expect(p.pinContext).toHaveBeenCalledTimes(1);
      expect(p.pinContext.mock.calls[0]?.[0].content).toContain('"stale": true');
      expect(p.pinContext.mock.calls[0]?.[0].content).toContain("Confirm the reviewed fixture");
      expect(p.pinContext.mock.calls[0]?.[0].content).not.toContain("Leave the second file pending");
      expect(reviewNoteQueues.get(key).map(n => n.sentAt !== undefined)).toEqual(byFile ? [true, false] : [true]);
    } finally { finish(updated); check.mockRestore(); }
  });

  it("reads each noted file's patch once, however many notes it has", async () => {
    reviewNoteQueues.update(key, () => queue({}, { line: 5 }, { line: 8 }, { path: "b.ts" }));
    const p = pane();
    await open(p);
    await settled();
    expect(p.patches.sort()).toEqual([["unstaged", "b.ts"], ["unstaged", "src/a.ts"]]);
    expect(status()).toBe("4 pending comments");
  });

  it("pins one file's notes under that file's label and leaves the rest pending", async () => {
    reviewNoteQueues.update(key, () => queue({}, { path: "b.ts", text: "Only b" }));
    const p = pane();
    await open(p);
    await click(byLabel("Send 1 comments on b.ts to agent")); await settled();
    expect(p.pinContext).toHaveBeenCalledTimes(1);
    const sent = p.pinContext.mock.calls[0]?.[0];
    expect(sent).toMatchObject({ kind: "text", label: "Diff review comments · b.ts" });
    expect(sent?.content).toContain("Only b");
    expect(sent?.content).not.toContain("Check this");
    expect(reviewNoteQueues.get(key).map((n) => n.sentAt !== undefined)).toEqual([false, true]);
    expect(status()).toBe("1 pending comments · 1 sent");
  });

  it.each(["all comments", "this file"] as const)("does not pin the old words when editing and immediately sending %s", async scope => {
    reviewNoteQueues.update(key, () => queue({ text: "Old wording" }, { path: "b.ts", text: "Send this other file" }));
    const p = pane();
    await open(p);
    const edit = byLabel("Edit comment on src/a.ts line 2");
    const stale = scope === "all comments" ? byText("Send 2 comments to agent") : byLabel("Send 1 comments on src/a.ts to agent");
    if (!edit || !stale) throw new Error("Expected Edit and Send in Changes");
    await act(() => { edit.click(); stale.click(); });
    await settled();
    expect(p.pinContext).not.toHaveBeenCalled();
    await type("Edit comment", "Updated wording");
    expect((byText("Send 2 comments to agent") as HTMLButtonElement).disabled).toBe(true);
    expect((byLabel("Send 1 comments on src/a.ts to agent") as HTMLButtonElement).disabled).toBe(true);
    expect(root.textContent).toContain("Save or cancel your edit before sending that comment.");

    await click(byLabel("Send 1 comments on b.ts to agent"));
    await settled();
    expect(p.pinContext.mock.calls.map(([pin]) => pin.content)).toEqual([expect.stringContaining("Send this other file")]);
    expect((byLabel("Edit comment") as HTMLTextAreaElement).value).toBe("Updated wording");
    await click(byText("Save"));
    await click(byText("Send 1 comments to agent"));
    await settled();
    expect(p.pinContext.mock.calls).toHaveLength(2);
    const delivered = p.pinContext.mock.calls[1]?.[0].content;
    expect(delivered).toContain("Updated wording");
    expect(delivered).not.toContain("Old wording");
  });

  it.each(["same note", "outside control"] as const)("leaves focus on the %s after a successful Save", async where => {
    reviewNoteQueues.update(key, () => queue({ text: "First fixture note" }, { line: 8, text: "Second fixture note" }));
    const p = pane();
    await open(p);
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      const edit = must(byLabel("Edit comment on src/a.ts line 8"));
      edit.focus();
      await click(edit);
      expect(document.activeElement).toBe(byLabel("Edit comment"));
      await type("Edit comment", "Revised second fixture note");
      const save = must(byText("Save"));
      expect(save.disabled).toBe(false);
      await act(() => {
        save.focus();
        save.click();
        if (where === "outside control") outside.focus();
      });
      expect(byLabel("Edit comment")).toBeNull();
      expect(reviewNoteQueues.get(key).map(note => [note.id, note.text])).toEqual([
        ["n1", "First fixture note"], ["n2", "Revised second fixture note"],
      ]);
      expect(p.pinContext).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(where === "same note" ? edit : outside);
    } finally { outside.remove(); }
  });

  it.each(["before repaint", "after repaint"] as const)("does not overwrite a review note changed by another pane %s", async when => {
    reviewNoteQueues.update(key, () => queue({ text: "Original wording" }));
    const p = pane();
    await open(p);
    await click(byLabel("Edit comment on src/a.ts line 2"));
    await type("Edit comment", "My unsaved wording");
    const save = must(byText("Save"));
    expect(save.disabled).toBe(false);
    const change = () => reviewNoteQueues.update(key, all => editNote(all, "n1", "Newer saved wording", 900));
    if (when === "before repaint") await act(() => { change(); save.click(); });
    else { await act(() => { change(); }); await click(byText("Save")); }

    expect(reviewNoteQueues.get(key)[0]?.text).toBe("Newer saved wording");
    expect((byLabel("Edit comment") as HTMLTextAreaElement)?.value).toBe("My unsaved wording");
    expect(root.textContent).toContain("The saved comment changed.");
    expect(root.textContent).toContain("Newer saved wording");
    expect(byText("Save")?.disabled).toBe(true);
    expect(p.pinContext).not.toHaveBeenCalled();

    const editor = byLabel("Edit comment") as HTMLTextAreaElement;
    const keep = must(byText("Keep my draft"));
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      const focusOwner = when === "before repaint" ? keep : outside;
      focusOwner.focus();
      expect(document.activeElement).toBe(focusOwner);
      await click(keep);
      expect(keep.isConnected).toBe(false);
      expect(document.activeElement).toBe(when === "before repaint" ? editor : outside);
    } finally { outside.remove(); }
    expect(reviewNoteQueues.get(key)[0]?.text).toBe("Newer saved wording");
    expect((byLabel("Edit comment") as HTMLTextAreaElement).value).toBe("My unsaved wording");
    await click(byText("Save"));
    expect(reviewNoteQueues.get(key)[0]?.text).toBe("My unsaved wording");
    expect(p.pinContext).not.toHaveBeenCalled();
  });

  it("lets a reviewer adopt saved conflict wording in place without resaving the note", async () => {
    reviewNoteQueues.update(key, () => queue({ text: "Original wording" }, { line: 3, text: "Sibling comment" }));
    const p = pane();
    await open(p);
    await click(byLabel("Edit comment on src/a.ts line 2"));
    await type("Edit comment", "Private local draft");
    await act(() => { reviewNoteQueues.update(key, all => editNote(all, "n1", "Latest saved wording", 900)); });
    const before = reviewNoteQueues.get(key);
    const editor = byLabel("Edit comment") as HTMLTextAreaElement;
    expect(editor.value).toBe("Private local draft");
    const useSaved = byText("Use saved wording instead");
    expect(useSaved).toBeTruthy();
    await click(useSaved);
    expect(byLabel("Edit comment")).toBe(editor);
    expect(editor.value).toBe("Latest saved wording");
    expect(byText("Keep my draft")).toBeUndefined();
    expect(byText("Save")?.disabled).toBe(true);
    expect(reviewNoteQueues.get(key)).toEqual(before);
    expect(p.pinContext).not.toHaveBeenCalled();
    await type("Edit comment", "New reviewed wording");
    await click(byText("Save"));
    expect(reviewNoteQueues.get(key).map(note => note.text)).toEqual(["New reviewed wording", "Sibling comment"]);
  });

  it("keeps a private review draft when the last saved comment is removed elsewhere", async () => {
    reviewNoteQueues.update(key, () => queue({ text: "Original saved comment" }));
    const p = pane();
    await open(p);
    await click(byLabel("Edit comment on src/a.ts line 2"));
    await type("Edit comment", "Keep my unsent correction");
    await act(() => { reviewNoteQueues.update(key, () => []); });

    const draft = byLabel("Unsaved edit to the removed comment") as HTMLTextAreaElement | null;
    expect(draft?.value).toBe("Keep my unsent correction");
    expect(draft?.readOnly).toBe(true);
    expect(byText("Save")).toBeUndefined();
    expect(reviewNoteQueues.get(key)).toEqual([]);
    expect(p.pinContext).not.toHaveBeenCalled();

    await click(byText("Discard local draft"));
    expect(byLabel("Unsaved edit to the removed comment")).toBeNull();
    expect(reviewNoteQueues.get(key)).toEqual([]);
    expect(p.pinContext).not.toHaveBeenCalled();
  });

  it("splits a long queue into numbered pins and marks all of it sent", async () => {
    reviewNoteQueues.update(key, () => queue(...Array.from({ length: 20 }, (_, i) => ({ line: i + 1, text: `${i} ${"w".repeat(300)}` }))));
    const p = pane();
    await open(p);
    await click(byText("Send 20 comments to agent")); await settled();
    const labels = p.pinContext.mock.calls.map(([item]) => item.label);
    expect(labels.length).toBeGreaterThan(1);
    expect(labels).toEqual(labels.map((_, i) => `Diff review comments (${i + 1} of ${labels.length})`));
    for (const [item] of p.pinContext.mock.calls) expect(item.content.length).toBeLessThan(4_000);
    expect(status()).toBe("20 sent");
  });

  it("sends only what the chat's pinned context has room for and says how many stayed", async () => {
    reviewNoteQueues.update(key, () => queue(...Array.from({ length: 20 }, (_, i) => ({ line: i + 1, text: `${i} ${"w".repeat(300)}` }))));
    const p = pane(Array.from({ length: 19 }, () => ({ content: "x" })));
    await open(p);
    await click(byText("Send 20 comments to agent")); await settled();
    expect(p.pinContext).toHaveBeenCalledTimes(1);
    const sent = reviewNoteQueues.get(key).filter((n) => n.sentAt !== undefined).length;
    expect(sent).toBeGreaterThan(0);
    expect(sent).toBeLessThan(20);
    expect(root.textContent).toContain(`${20 - sent} comments did not fit in this chat's pinned context. Unpin older items in the Inspector, then send again.`);
    expect(status()).toBe(`${20 - sent} pending comments · ${sent} sent`);
    // Nothing fits now: nothing more is pinned and the queue is as it was.
    await click(byText(`Send ${20 - sent} comments to agent`)); await settled();
    expect(p.pinContext).toHaveBeenCalledTimes(1);
    expect(status()).toBe(`${20 - sent} pending comments · ${sent} sent`);
  });

  it("keeps a note pending when it was edited while its send was in flight", async () => {
    reviewNoteQueues.update(key, () => queue({}, { line: 5, text: "Second" }));
    const p = pane();
    let finish!: () => void;
    p.pinContext.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await open(p);
    await click(byText("Send 2 comments to agent"));
    await act(() => { reviewNoteQueues.update(key, (all) => editNote(all, "n2", "Second, reworded", 900)); });
    await act(async () => { finish(); await Promise.resolve(); }); await settled();
    expect(reviewNoteQueues.get(key).map((n) => n.sentAt !== undefined)).toEqual([true, false]);
    expect(status()).toBe("1 pending comments · 1 sent");
  });

  it("keeps the notes pending and shows the reason when pinning fails", async () => {
    reviewNoteQueues.update(key, () => queue({}));
    const p = pane();
    p.pinContext.mockRejectedValueOnce(new Error("Wait for the run to finish first."));
    await open(p);
    await click(byText("Send 1 comments to agent")); await settled();
    expect(root.textContent).toContain("Wait for the run to finish first.");
    expect(status()).toBe("1 pending comments");
  });

  it("marks the notes sent when the pane closed before the send finished", async () => {
    reviewNoteQueues.update(key, () => queue({}));
    const p = pane();
    let finish!: () => void;
    p.pinContext.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await open(p);
    await click(byText("Send 1 comments to agent"));
    await act(() => render(null, root));
    await act(async () => { finish(); await Promise.resolve(); }); await settled();
    expect(reviewNoteQueues.get(key)[0]?.sentAt).toBeTypeOf("number");
  });

  it("stops pinning when the person opens another chat part-way", async () => {
    reviewNoteQueues.update(key, () => queue(...Array.from({ length: 20 }, (_, i) => ({ line: i + 1, text: `${i} ${"w".repeat(300)}` }))));
    const p = pane();
    p.pinContext.mockImplementationOnce(async () => { (p.c.state as { conv: unknown }).conv = { id: "chat-2" }; });
    await open(p);
    await click(byText("Send 20 comments to agent")); await settled();
    expect(p.pinContext).toHaveBeenCalledTimes(1);
    const all = reviewNoteQueues.get(key);
    expect(all.some((n) => n.sentAt !== undefined)).toBe(true);
    expect(all.some((n) => n.sentAt === undefined)).toBe(true);
  });

  it("does not pin a later chunk whose note was edited or deleted while an earlier chunk was being pinned", async () => {
    reviewNoteQueues.update(key, () => queue(...Array.from({ length: 20 }, (_, i) => ({ line: i + 1, text: `note${i} ${"w".repeat(300)}` }))));
    const p = pane();
    let finish!: () => void;
    p.pinContext.mockImplementationOnce(async (item: Pin) => { await new Promise<void>((resolve) => { finish = resolve; }); p.conv.pinnedContext.push({ id: "first", addedAt: 1, ...item }); });
    await open(p);
    await click(byText("Send 20 comments to agent"));
    const last = reviewNoteQueues.get(key)[19]?.id ?? "";
    await act(() => { reviewNoteQueues.update(key, (all) => editNote(all, last, "Reworded", 900)); });
    await act(async () => { finish(); await Promise.resolve(); }); await settled();
    const pinned = p.pinContext.mock.calls.map(([pin]) => pin.content).join("\n");
    expect(p.pinContext.mock.calls.length).toBeGreaterThan(0);
    expect(pinned).not.toContain("note19 ");
    expect(pinned).not.toContain("Reworded");
    const all = reviewNoteQueues.get(key);
    expect(all[0]?.sentAt).toBeTypeOf("number");
    expect(all[19]?.sentAt).toBeUndefined();
    // The next send delivers what waited, once, as it now reads.
    await vi.waitFor(() => expect(buttons().find((b) => /^Send \d+ comments to agent$/.test(b.textContent ?? ""))?.disabled).toBe(false));
    await click(buttons().find((b) => /^Send \d+ comments to agent$/.test(b.textContent ?? ""))); await settled();
    const every = p.pinContext.mock.calls.map(([pin]) => pin.content).join("\n");
    expect(every.split("Reworded").length - 1).toBe(1);
    expect(every).not.toContain("note19 ");
    expect(reviewNoteQueues.get(key).every((n) => n.sentAt !== undefined)).toBe(true);
  });

  it("refuses a second send of the same queue from a pane reopened while the first is still going", async () => {
    reviewNoteQueues.update(key, () => queue({}));
    const p = pane();
    let finish!: () => void;
    p.pinContext.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    await open(p);
    await click(byText("Send 1 comments to agent"));
    await act(() => render(null, root));
    await open(p);
    await click(byText("Send 1 comments to agent")); await settled();
    expect(p.pinContext).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain("These comments are already being sent.");
    await act(async () => { finish(); await Promise.resolve(); }); await settled();
    expect(reviewNoteQueues.get(key)[0]?.sentAt).toBeTypeOf("number");
    expect(status()).toBe("1 sent");
    // The queue is free again for the next send.
    expect(reviewNoteQueues.beginSend(key)).toBe(true);
  });

  it("keeps an unsaved chat's notes to its own pane", async () => {
    const state = { conv: null, sessions: {}, runs: {} } as unknown as UiState;
    const c = { state, gitRepo: () => ({ repo }), gitChanges: async () => ({ status: { repo, branch: "fixture", ahead: 0, behind: 0, files: [] }, diff: { files: [], patch: null } }) } as unknown as Controller;
    reviewNoteQueues.update(reviewNoteQueues.key("", repo), () => queue({}));
    await act(async () => render(<ChangesPane c={c} s={state} />, root));
    await settled();
    expect(byLabel("Review notes")).toBeNull();
  });
});
