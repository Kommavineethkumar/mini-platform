// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { PacketCorrections } from "./sections/PacketCorrections";

const scope = { projectId: "project", packetId: "packet", revision: 1, snapshotId: "snapshot" };
const { read, exchange } = vi.hoisted(() => ({ read: vi.fn(), exchange: vi.fn() }));
vi.mock("./host", async original => ({
  ...await original<typeof import("./host")>(),
  mini: { context: { workspace: "team", project: "project" }, kv: { get: async () => undefined, compareExchange: exchange } },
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
