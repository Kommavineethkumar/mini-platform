import { expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("./mini", () => ({ mini: { call } }));
import { askCollecting, collectLabel, collectingNote } from "./collectNote";

it("names the note Notes says, keeps the newest answer, and names none when Notes is older or away", async () => {
  let slow!: (v: unknown) => void;
  call.mockReturnValueOnce(new Promise((r) => { slow = r; })).mockResolvedValueOnce({ note: { id: "n_2", title: "Laptops\nfor us" } });
  const first = askCollecting();
  await askCollecting();
  slow({ note: { id: "n_1", title: "Old" } });
  await first;
  expect(collectingNote.value).toEqual({ id: "n_2", title: "Laptops for us" });
  expect(collectLabel("Laptops for us")).toBe("Add to “Laptops for us”");
  expect(collectLabel("a".repeat(60))).toHaveLength("Add to “”".length + 40);
  call.mockRejectedValueOnce(new Error("No such action"));
  await askCollecting();
  expect(collectingNote.value).toBeNull();
});
