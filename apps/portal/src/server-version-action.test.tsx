// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({ account: "first", confirm: vi.fn(), block: vi.fn(), unblock: vi.fn(), toast: vi.fn() }));
vi.mock("./kitx", async (orig) => ({
  ...(await orig<typeof import("./kitx")>()), confirmDialog: fixture.confirm, toast: fixture.toast,
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()), getAccount: () => fixture.account, blockVersion: fixture.block, unblockVersion: fixture.unblock,
}));

const { VersionBlock } = await import("./sections/Server");
const root = document.createElement("div");
document.body.append(root);
afterEach(async () => { await act(() => render(null, root)); vi.resetAllMocks(); fixture.account = "first"; });
const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent?.trim() === text)!;
async function fill() {
  await act(() => render(h(VersionBlock, {}), root));
  await act(() => {
    const inputs = [...root.querySelectorAll("input")];
    ["com.fixture.notes", "1.2.0", "Fixture reason"].forEach((value, i) => {
      const input = inputs[i];
      if (!input) throw new Error(`missing input ${i}`);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
}

it("keeps one exact Server package action under review and through completion", async () => {
  let approve!: (answer: boolean) => void;
  let finish!: () => void;
  const review = new Promise<boolean>(resolve => { approve = resolve; });
  const writing = new Promise<void>(resolve => { finish = resolve; });
  fixture.confirm.mockReturnValueOnce(review).mockResolvedValue(false);
  fixture.block.mockReturnValueOnce(writing);
  try {
    await fill();
    await act(() => { button("Block version").click(); button("Unblock version").click(); });
    expect(fixture.confirm).toHaveBeenCalledTimes(1);
    expect(fixture.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: "Block com.fixture.notes 1.2.0?" }));
    expect([...root.querySelectorAll("input")].every(i => i.disabled)).toBe(true);
    expect(fixture.block).not.toHaveBeenCalled();
    await act(async () => { approve(true); await review; });
    await vi.waitFor(() => expect(fixture.block).toHaveBeenCalledExactlyOnceWith("com.fixture.notes", "1.2.0", "Fixture reason"));
    expect(button("Unblock version").disabled).toBe(true);
    await act(async () => { finish(); await writing; });
    expect(fixture.unblock).not.toHaveBeenCalled();
    expect(fixture.toast).toHaveBeenCalledExactlyOnceWith("Blocked com.fixture.notes 1.2.0");
    expect(button("Block version").disabled).toBe(false);
  } finally { approve(false); finish(); }
});

it("reviews and acts on the latest package, version and reason typed before repaint", async () => {
  fixture.confirm.mockResolvedValueOnce(true);
  fixture.block.mockResolvedValueOnce(undefined);
  await fill();
  const block = button("Block version");
  await act(() => {
    const inputs = root.querySelectorAll("input");
    ["com.fixture.reader", "2.1.0", "New fixture reason"].forEach((value, i) => {
      const input = inputs[i];
      if (!input) throw new Error(`missing input ${i}`);
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    block.click();
  });
  expect(fixture.confirm).toHaveBeenCalledTimes(1);
  expect(fixture.confirm.mock.calls[0]?.[0]?.title).toBe("Block com.fixture.reader 2.1.0?");
  expect(fixture.block).toHaveBeenCalledExactlyOnceWith("com.fixture.reader", "2.1.0", "New fixture reason");
});

it("drops an old Server version confirmation after changing Portal account", async () => {
  let approve!: (answer: boolean) => void;
  const review = new Promise<boolean>(resolve => { approve = resolve; });
  fixture.confirm.mockReturnValueOnce(review);
  try {
    await fill();
    await act(() => button("Unblock version").click());
    fixture.account = "second";
    await act(async () => { approve(true); await review; });
    expect(fixture.unblock).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
  } finally { approve(false); }
});

it("aborts a pending Server package review when its sheet is closed", async () => {
  let approve!: (answer: boolean) => void;
  const review = new Promise<boolean>(resolve => { approve = resolve; });
  fixture.confirm.mockReturnValueOnce(review);
  try {
    await fill();
    await act(() => button("Block version").click());
    const signal = fixture.confirm.mock.calls[0]?.[0]?.signal as AbortSignal;
    expect(signal.aborted).toBe(false);
    await act(() => render(null, root));
    expect(signal.aborted).toBe(true);
    await act(async () => { approve(true); await review; });
    expect(fixture.block).not.toHaveBeenCalled();
    expect(fixture.toast).not.toHaveBeenCalled();
  } finally { approve(false); }
});

it.each(["confirmed", "refused"] as const)("keeps a late %s write out of the new Server view", async outcome => {
  let finish!: () => void;
  let fail!: (error: Error) => void;
  const request = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject; });
  fixture.confirm.mockResolvedValueOnce(true);
  fixture.block.mockReturnValueOnce(request);
  try {
    await fill();
    await act(() => button("Block version").click());
    await vi.waitFor(() => expect(fixture.block).toHaveBeenCalledTimes(1));
    await act(() => render(null, root));
    fixture.account = "second";
    await fill();
    const reason = root.querySelectorAll<HTMLInputElement>("input")[2]!;
    await act(() => {
      reason.value = "New operator draft";
      reason.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      if (outcome === "confirmed") finish();
      else fail(new Error("Fixture refusal"));
      await request.catch(() => {});
    });
    expect(reason.value).toBe("New operator draft");
    expect(button("Block version").disabled).toBe(false);
    expect(fixture.toast).not.toHaveBeenCalled();
    expect(fixture.block).toHaveBeenCalledTimes(1);
    expect(fixture.unblock).not.toHaveBeenCalled();
  } finally { finish(); }
});
