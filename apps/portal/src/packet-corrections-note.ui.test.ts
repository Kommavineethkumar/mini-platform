// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PacketCorrections } from "./sections/PacketCorrections";
const must = <T,>(v: T | null | undefined, what = "value"): T => { if (v == null) throw new Error(`missing ${what}`); return v; };

const scope = { projectId: "project", packetId: "packet", revision: 1, snapshotId: "snapshot" };
const { read, exchange, get, history, followUp } = vi.hoisted(() => ({
  read:vi.fn(), exchange:vi.fn(), get:vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined),
  history:vi.fn(), followUp:vi.fn(),
}));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "team", project: "project" }, kv: { get, compareExchange: exchange } },
}));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  getAccount: () => "fixture",
  packetCorrections: { list: read, followUp },
  packetHistory: history,
}));

it("reviews the current correction note rather than the previously painted draft", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  read.mockResolvedValue({ ...scope, current: true, canRequest: true, truncated: false, corrections: [] });
  const button = (text: string) => {
    const match = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text);
    if (!match) throw new Error(`Missing button "${text}"`);
    return match;
  };
  const requestId = vi.spyOn(crypto, "randomUUID");
  try {
    await act(() => render(h(PacketCorrections, { scope, account: "fixture", person: "recipient", author: "author",
      authorName: "Fixture author", title: "Fixture packet", onOpen: vi.fn() }), root));
    await act(() => button("Read correction requests").click());
    const note = await vi.waitFor(() => {
      const field = root.querySelector("textarea");
      if (!field) throw new Error("Missing correction note field");
      return field;
    });
    const type = (value: string) => { note.value = value; note.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("Earlier note"));
    await act(() => { type("Current correction note"); button("Review correction request").click(); });
    const review = root.querySelector('[aria-label="Confirm packet correction"]');
    expect(review?.textContent).toContain("Current correction note");
    expect(review?.textContent).not.toContain("Earlier note");
    await act(() => { button("Cancel").click(); button("Send correction request").click(); });
    expect(requestId).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    requestId.mockRestore();
    read.mockReset();
    exchange.mockReset();
  }
});

it.each([false, true])("requires finished correction text and a fresh review after composition (previous preview: %s)", async withPreview => {
  const root = document.body.appendChild(document.createElement("div"));
  read.mockResolvedValue({ ...scope, current: true, canRequest: true, truncated: false, corrections: [] });
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing button "${label}"`);
    return found;
  };
  const requestId = vi.spyOn(crypto, "randomUUID");
  exchange.mockResolvedValue(false);
  try {
    await act(() => render(h(PacketCorrections, { scope, account: "fixture", person: "recipient", author: "author",
      authorName: "Fixture author", title: "Fixture packet", onOpen: vi.fn() }), root));
    await act(() => button("Read correction requests").click());
    const note = await vi.waitFor(() => {
      const field = root.querySelector("textarea");
      if (!field) throw new Error("Missing correction note field");
      return field;
    });
    const type = (value: string) => { note.value = value; note.dispatchEvent(new Event("input", { bubbles: true })); };
    const review = () => root.querySelector('[aria-label="Confirm packet correction"]');
    await act(() => type("Previously finished"));
    if (withPreview) await act(() => button("Review correction request").click());
    const staleSend = withPreview ? button("Send correction request") : undefined;
    await act(() => {
      note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      staleSend?.click();
      type("kana");
      if (!withPreview) button("Review correction request").click();
    });
    expect(requestId, "A composing correction cannot use a previous preview").not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
    expect(review(), "A composing correction cannot use a previous preview or provisional text").toBeNull();
    expect(button("Review correction request").disabled).toBe(true);

    await act(() => {
      note.value = "確定した修正";
      note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    expect(review()).toBeNull();
    await act(() => button("Review correction request").click());
    expect(review()?.textContent).toContain("確定した修正");
    expect(review()?.textContent).not.toContain("Previously finished");
    expect(review()?.textContent).not.toContain("kana");
    expect(requestId).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    requestId.mockRestore();
    read.mockReset();
    exchange.mockReset();
  }
});

it("keeps the composing correction note when the list is manually reread", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const fixture = { ...scope, current: true, canRequest: true, truncated: false, corrections: [] };
  let finish!: (value: typeof fixture) => void;
  const later = new Promise<typeof fixture>(resolve => { finish = resolve; });
  read.mockReset().mockResolvedValueOnce(fixture).mockReturnValueOnce(later);
  const button = (label: string) => {
    const control = [...root.querySelectorAll("button")].find(item => item.textContent?.trim() === label);
    if (!control) throw new Error(`Missing button "${label}"`);
    return control;
  };
  const editor = () => root.querySelector("textarea");
  const requestId = vi.spyOn(crypto, "randomUUID");
  try {
    await act(() => render(h(PacketCorrections, { scope, account: "fixture", person: "recipient", author: "author",
      authorName: "Fixture author", title: "Fixture packet", onOpen: vi.fn() }), root));
    const reload = button("Read correction requests");
    await act(() => reload.click());
    const note = await vi.waitFor(() => {
      const field = editor();
      if (!field) throw new Error("Missing correction note field");
      return field;
    });
    const type = (value: string) => { note.value = value; note.dispatchEvent(new Event("input", { bubbles: true })); };
    await act(() => type("Previously finished"));
    await act(() => {
      note.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      type("kana");
      reload.click();
    });
    expect(read, "Manual correction read must wait for composition to finish").toHaveBeenCalledTimes(1);
    expect(reload.disabled).toBe(true);
    expect(editor()).toBe(note);
    expect(note.value).toBe("kana");

    await act(() => {
      note.value = "確定した修正";
      note.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    await act(() => { reload.click(); reload.click(); });
    expect(read.mock.calls).toEqual([["fixture", scope], ["fixture", scope]]);
    await act(async () => { finish(fixture); });
    await vi.waitFor(() => expect(editor()?.value).toBe("確定した修正"));
    const confirmation = () => root.querySelector('[aria-label="Confirm packet correction"]');
    expect(confirmation()).toBeNull();
    await act(() => button("Review correction request").click());
    expect(confirmation()?.textContent).toContain("確定した修正");
    expect(confirmation()?.textContent).not.toContain("kana");
    expect(confirmation()?.textContent).not.toContain("Previously finished");
    expect(requestId).not.toHaveBeenCalled();
    expect(exchange).not.toHaveBeenCalled();
  } finally {
    await act(() => { render(null, root); finish(fixture); });
    root.remove();
    requestId.mockRestore();
    read.mockReset();
    exchange.mockReset();
  }
});

it("retries an unreadable private correction check without writing or calling Portal", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const saved = { v: 1, requestId: "f94e1cab-4085-4efd-923e-d1618b300b37", noteHash: "a".repeat(64) };
  get.mockClear().mockRejectedValueOnce(new Error("Fixture local check unavailable")).mockImplementationOnce(async () => saved);
  try {
    await act(() => render(h(PacketCorrections, { scope, account: "fixture", person: "recipient", author: "author",
      authorName: "Fixture author", title: "Fixture packet", onOpen: vi.fn() }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not load your private correction check."));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry private correction check");
    if (!retry) throw new Error("Missing local correction retry");
    expect(root.textContent).not.toContain("Check saved correction");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Check saved correction"));
    expect(root.textContent).not.toContain("Review correction request");
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1]).toEqual(get.mock.calls[0]);
    expect(exchange).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    get.mockReset().mockResolvedValue(undefined);
  }
});

it("lets the packet author retry the private follow-up journal without recording anything", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const saved = { id: "correction", target: { targetRevision: 2, targetSnapshotId: "next" },
    attemptId: "f94e1cab-4085-4efd-923e-d1618b300b37" };
  get.mockClear().mockRejectedValueOnce(new Error("Fixture local follow-up journal unavailable")).mockResolvedValueOnce(saved);
  read.mockClear();
  exchange.mockClear();
  try {
    await act(() => render(h(PacketCorrections, { scope, account: "fixture", person: "author", author: "author",
      authorName: "Fixture author", title: "Fixture packet", onOpen: vi.fn() }), root));
    await vi.waitFor(() => expect(root.textContent).toContain("Mini could not load the private follow-up check."));
    const retry = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry private follow-up check");
    if (!retry) throw new Error("Missing local follow-up retry");
    expect(root.textContent).not.toContain("Check saved follow-up");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(root.textContent).toContain("Check saved follow-up"));
    expect(root.textContent).not.toContain("Retry private follow-up check");
    expect(root.textContent).not.toContain("Choose follow-up revision");
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1]).toEqual(get.mock.calls[0]);
    expect(exchange).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    get.mockReset().mockResolvedValue(undefined);
  }
});

it("retains the packet follow-up choice while appending older eligible revisions", async () => {
  const root = document.body.appendChild(document.createElement("div"));
  const correction = { ...scope, id:"correction", authorId:"author", requesterId:"recipient",
    note:"Check this claim.", response:{ action:"acknowledged", recordedAt:10 } };
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
    if (!found) throw new Error(`Missing ${label}`);
    return found;
  };
  const select = () => root.querySelector<HTMLSelectElement>("select");
  read.mockResolvedValue({ ...scope, current:true, canRequest:false, canFollowUp:true, truncated:false, corrections:[correction] });
  followUp.mockResolvedValue({ ...scope, correctionId:correction.id, followUp:null });
  history.mockResolvedValueOnce({ revisions:[{ revision:3, snapshotId:"revision-three", readable:true }], nextBefore:3 })
    .mockResolvedValueOnce({ revisions:[{ revision:2, snapshotId:"revision-two", readable:true }], nextBefore:null });
  try {
    const open = vi.fn();
    await act(() => render(h(PacketCorrections, { scope, account:"fixture", person:"author", author:"author",
      authorName:"Fixture author", title:"Fixture packet", onOpen:open }), root));
    await act(() => button("Read correction requests").click());
    await vi.waitFor(() => expect(button("Choose follow-up revision")).toBeDefined());
    await act(() => button("Choose follow-up revision").click());
    await vi.waitFor(() => expect(select()).not.toBeNull());
    await act(() => {
      const choice = must(select(), "follow-up select");
      choice.value="revision-three";
      choice.dispatchEvent(new Event("change", { bubbles:true }));
    });
    expect(button("Confirm follow-up").disabled).toBe(false);
    await act(() => button("Show older follow-up choices").click());
    await vi.waitFor(() => expect([...must(select(), "follow-up select").options].map(option => option.value)).toEqual(["","revision-three","revision-two"]));
    expect(select()?.value, "Showing earlier revisions must not erase the reviewed choice").toBe("revision-three");
    expect(button("Confirm follow-up").disabled).toBe(false);
    expect(history.mock.calls).toEqual([["fixture","project","packet",undefined], ["fixture","project","packet",3]]);
    expect(followUp).toHaveBeenCalledTimes(1);
    expect(exchange).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    read.mockReset();
    followUp.mockReset();
    history.mockReset();
    exchange.mockReset();
  }
});
