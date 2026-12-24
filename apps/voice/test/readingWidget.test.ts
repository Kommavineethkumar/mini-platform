// "Go on listening" (src/widgets.ts readingWidget): names and how far, never the words.
import { checkWidgetData } from "@mini/sdk";
import { expect, it } from "vitest";
import { KEPT_MS } from "../src/core/readKept";
import { readingWidget } from "../src/widgets";

const NOW = 1_800_000_000_000;
it("lists what was stopped part way, each opening where it stopped", () => {
  const w = readingWidget([{ id: "abc123", title: "How tides work", from: "dev.mini.notes", at: 4, of: 10, when: NOW - 1000 }, { id: "old123", title: "Old", from: "", at: 1, of: 9, when: NOW - KEPT_MS - 1 }], NOW);
  expect(checkWidgetData(w)).toBeNull();
  expect(w.kind === "list" && w.items).toMatchObject([{ title: "How tides work", subtitle: "40% heard", private: true, open: { app: "dev.mini.voice", params: { listen: { id: "abc123", at: 4 } } } }]);
  expect(readingWidget(null, NOW).kind).toBe("empty");
});
