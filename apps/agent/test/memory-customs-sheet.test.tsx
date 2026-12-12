// @vitest-environment happy-dom
// Customs (labs): a note written in a Room shows that Room's name in the Memory sheet, beside its other chips; a shared
// note shows nothing new.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Controller, UiState } from "../src/ui/controller";
import { MemorySheet } from "../src/ui/MemorySheet";

const T0 = 1_700_000_000_000;

const note = (id: string, text: string, room?: { room: string; roomName?: string }) => ({
  id, text, type: "fact", scope: "workspace", status: "active", author: "agent", importance: 3, uses: 0, chats: [],
  createdAt: T0, updatedAt: T0, validFrom: T0, source: { kind: "run", at: T0 }, origin: {}, pinned: false, ...room,
});

describe("the Memory sheet's Room sign", () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement("div");
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });

  it("names the Room on a tagged note and adds nothing to a shared one", async () => {
    const items = [
      note("m_1", "Atlas pays for 400 seats", { room: "rm_atlas001", roomName: "Client Atlas" }),
      note("m_2", "Birch was quoted 9% off", { room: "rm_birch001" }),
      note("m_3", "The staging server is called Orion"),
    ];
    const c = { mini: { settings: {} }, closeMemory: vi.fn() };
    const s = { memory: { open: true, loading: false, items, files: [], commits: [], personWide: false, ctx: {} }, convs: [] };
    await act(() => render(<MemorySheet c={c as unknown as Controller} s={s as unknown as UiState} />, root));
    const chips = (text: string) => {
      const row = [...document.querySelectorAll(".mem-item")].find((r) => r.querySelector(".mem-text")?.textContent === text);
      return [...(row?.querySelectorAll(".mem-chips > *") ?? [])].map((p) => p.textContent?.trim());
    };
    expect(chips("Atlas pays for 400 seats")).toContain("Room: Client Atlas");
    expect(chips("Birch was quoted 9% off")).toContain("In one room");
    expect(chips("The staging server is called Orion").some((t) => t?.startsWith("Room") || t === "In one room")).toBe(false);
  });
});
