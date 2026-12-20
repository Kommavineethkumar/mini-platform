// Only Controller's branch-switch/edit methods run; the constructor, real host and chat reader do not.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContextAttachment, Conversation } from "../src/core/types";
import { Controller } from "../src/ui/controller";

function hold() {
  let release: () => void = () => { throw new Error("Fixture hold was not initialized"); };
  const pending = new Promise<void>(resolve => { release = () => resolve(); });
  return { pending, release };
}

function chat(id: string): Conversation {
  return {
    id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [], activeBranchId: "main",
    branches: [
      { id: "main", label: "First", createdAt: 1, updatedAt: 1, items: [], history: [] },
      { id: "next", label: "Second", createdAt: 2, updatedAt: 2, items: [], history: [] },
    ],
  };
}

function fixture(failEdit = false) {
  const left = chat("A"), right = chat("B");
  const saved = new Map([[left.id, left], [right.id, right]]);
  const state = {
    conv: left, sessions: {}, error: undefined as string | undefined,
    prefill: undefined as { text: string; n: number } | undefined,
    attachments: [] as ContextAttachment[],
  };
  const heldEdit = hold(), heldB = hold(), heldA = hold(), openingA = hold();
  let pauseA = false;
  const save = vi.fn(async (id: string, fn: (draft: Conversation) => unknown) => {
    const previous = saved.get(id);
    if (!previous) throw new Error("Unexpected fixture chat");
    const next = structuredClone(previous);
    if (fn(next) === false) return previous;
    saved.set(id, next);
    return next;
  });
  const surface = Object.assign(Object.create(Controller.prototype) as object, {
    state, navSeq: 0, disposed: false,
    set: (changes: Partial<typeof state>) => { Object.assign(state, changes); },
    withListFields: (value: Conversation) => value,
    announce: vi.fn(), replayEnabled: () => true,
    focusReplay: () => { throw new Error("No run focus in this fixture"); },
    store: {
      modifyConversation: save,
      async withBotLock(id: string, operation: () => Promise<Conversation>) {
        if (id !== "A") throw new Error("Only the originating fake chat may be edited");
        await heldEdit.pending;
        if (failEdit) throw new Error("Fixture edit refused");
        return operation();
      },
    },
  });
  // Model only open's request/accept navigation fence, not any App, SDK, storage, or read code.
  const open = vi.fn(async (id: string) => {
    const nav = ++surface.navSeq;
    if (id === "A" && pauseA) { openingA.release(); await heldA.pending; }
    if (id === "B") await heldB.pending;
    if (nav !== surface.navSeq) return false;
    const next = saved.get(id);
    if (!next) throw new Error("Unexpected fixture chat");
    state.conv = next;
    if (id === "B") {
      state.prefill = { text: "B fixture draft", n: 1 };
      state.attachments = [{kind: "text", label: "B fixture attachment", text: "inert"}];
    }
    return true;
  });
  const controller = Object.assign(surface, { open }) as unknown as Controller;
  return { controller, state, saved, save, open, heldEdit, heldB, heldA, openingA, pauseRefresh: () => { pauseA = true; } };
}

describe("Agent chat version navigation ownership", () => {
  it("does not cancel a newer held chat read when the originating version edit finishes", async () => {
    const f = fixture();
    const switchVersion = f.controller.switchChatBranch("next");
    const newerOpen = f.open("B");
    expect(f.state.conv.id).toBe("A");
    f.heldEdit.release();
    const staleResult = await switchVersion;
    f.heldB.release();

    expect(await newerOpen).toBe(true);
    expect(staleResult).toBe(false);
    expect(f.open.mock.calls).toEqual([["B"]]);
    expect(f.state.conv.id).toBe("B");
    expect(f.state.error).toBeUndefined();
    expect(f.save.mock.calls.map(([id]) => id)).toEqual(["A"]);
    expect(f.saved.get("A")?.activeBranchId).toBe("next");
    expect(f.saved.get("B")?.activeBranchId).toBe("main");
  });

  it("keeps a successful version switch and refresh in the same chat", async () => {
    const f = fixture();
    const switchVersion = f.controller.switchChatBranch("next");
    expect(f.open).not.toHaveBeenCalled();
    f.heldEdit.release();

    expect(await switchVersion).toBe(true);
    expect(f.open.mock.calls).toEqual([["A"]]);
    expect(f.save.mock.calls.map(([id]) => id)).toEqual(["A"]);
    expect(f.state.conv).toMatchObject({ id: "A", activeBranchId: "next" });
  });
});

it.each([false, true])("honors error ownership when a version edit fails (leaving %s)", async leaving => {
  const f = fixture(true);
  const result = f.controller.switchChatBranch("next");
  const opening = leaving ? f.open("B") : undefined;
  f.heldEdit.release();
  expect(await result).toBe(false);
  f.heldB.release();
  if (opening) expect(await opening).toBe(true);
  expect(f.state.error).toBe(leaving ? undefined : "Fixture edit refused");
  expect(f.save).not.toHaveBeenCalled();
  expect(f.open.mock.calls).toEqual(leaving ? [["B"]] : []);
});

function withPeek(f: ReturnType<typeof fixture>) {
  return Object.assign(f.state, {
    runs: {}, replayPeek: { convId: "A", branchId: "next", runs: {} },
    replayPeekBack: undefined as object | undefined,
  });
}

it("keeps Replay switch and switch-back in the same chat", async () => {
  const f = fixture();
  const state = withPeek(f);
  const switching = f.controller.replayPeekSwitch();
  f.heldEdit.release();
  expect(await switching).toBe(true);
  expect(state.replayPeekBack).toMatchObject({ convId: "A", from: "main", to: "next" });
  expect(await f.controller.replayPeekSwitchBack()).toContain("First");
  expect(state.replayPeekBack).toBeUndefined();
  expect(f.saved.get("A")?.activeBranchId).toBe("main");
  expect(f.open.mock.calls).toEqual([["A"], ["A"]]);
});

it("does not publish Replay switch-back state over a newer chat opening", async () => {
  const f = fixture();
  const state = withPeek(f);
  const switching = f.controller.replayPeekSwitch();
  const opening = f.open("B");
  f.heldEdit.release();
  const applied = await switching;
  f.heldB.release();
  expect(await opening).toBe(true);
  expect(applied).toBe(false);
  expect(state.replayPeekBack).toBeUndefined();
  expect(f.saved.get("A")?.activeBranchId).toBe("next");
});

afterEach(() => vi.unstubAllGlobals());

function branchDraftFixture() {
  vi.stubGlobal("crypto", {randomUUID: () => "00000000-0000-4000-8000-000000000001"});
  const f = fixture();
  const a = f.state.conv;
  a.items = [{ kind: "user", id: "fixture-item", at: 1, text: "A fixture text", attachments: [{ kind: "text", label: "A fixture attachment" }] }];
  a.history = [{ role: "user", content: "A fixture text" }];
  return f;
}

it.each(["B opening", "B shown", "A refreshing"] as const)("does not move a retired branch draft (%s)", async timing => {
  const f = branchDraftFixture();
  if (timing === "A refreshing") f.pauseRefresh();
  const branch = f.controller.branchChatFromItem("fixture-item", { edit: true });
  if (timing === "A refreshing") {
    f.heldEdit.release();
    await f.openingA.pending;
  }
  const openB = f.open("B");
  if (timing !== "B opening") { f.heldB.release(); expect(await openB).toBe(true); }
  if (timing !== "A refreshing") f.heldEdit.release();
  if (timing === "A refreshing") f.heldA.release();
  const applied = await branch;
  if (timing === "B opening") f.heldB.release();
  expect(await openB).toBe(true);
  expect(applied).toBe(false);
  expect(f.open.mock.calls).toEqual(timing === "A refreshing" ? [["A"], ["B"]] : [["B"]]);
  expect(f.state.conv.id).toBe("B");
  expect(f.state.prefill).toEqual({ text: "B fixture draft", n: 1 });
  expect(f.state.attachments.map(a => a.label)).toEqual(["B fixture attachment"]);
  expect(f.save.mock.calls.map(([id]) => id)).toEqual(["A"]);
  expect(f.saved.get("A")?.branches).toHaveLength(3);
  expect(f.saved.get("B")?.branches).toHaveLength(2);
});

it("keeps the edit prefill and the confirmed branch in the originating chat", async () => {
  const f = branchDraftFixture();
  const branch = f.controller.branchChatFromItem("fixture-item", { edit: true });
  f.heldEdit.release();
  const applied = await branch;
  expect(f.state.error).toBeUndefined();
  expect(applied).toBe(true);
  expect(f.open.mock.calls).toEqual([["A"]]);
  expect(f.state.prefill).toEqual({ text: "A fixture text", n: 1 });
  expect(f.state.attachments.map(a => a.label)).toEqual(["A fixture attachment"]);
  expect(f.saved.get("A")?.branches).toHaveLength(3);
});
