// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PacketCorrections } from "./sections/PacketCorrections";

const scope = { projectId: "project", packetId: "packet", revision: 1, snapshotId: "snapshot" };
const { read, exchange, get } = vi.hoisted(() => ({ read: vi.fn(), exchange: vi.fn(), get: vi.fn<() => Promise<unknown>>().mockResolvedValue(undefined) }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "team", project: "project" }, kv: { get, compareExchange: exchange } },
}));
vi.mock("./portal", async original => ({
  ...await original<typeof import("./portal")>(),
  getAccount: () => "fixture",
  packetCorrections: { list: read },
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
