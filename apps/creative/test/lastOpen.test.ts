// The sessions opened last (src/lastOpen.ts): what is kept, and the widget made from it.
import { checkWidgetData } from "@mini/sdk";
import { describe, expect, it } from "vitest";
import manifest from "../manifest.json";
import { KEEP, lastWidget, readLast, withLast } from "../src/lastOpen";
import { parseParams } from "../src/model";

const open = (session: string, title = session) => ({ session, title, kind: "brainstorm" as const });

describe("sessions opened last", () => {
  it("keeps the newest few, each once, by the name it has now", () => {
    let v: unknown = null;
    for (let i = 0; i < 9; i++) v = withLast(v, open(`c${i}`), i + 1);
    v = withLast(v, open("c7", "Names for the fair"), 50);
    const all = readLast(v);
    expect(all).toHaveLength(KEEP);
    expect(all.slice(0, 2).map((x) => x.title)).toEqual(["Names for the fair", "c8"]);
    expect(readLast([null, 3, { session: "../x", title: "a", kind: "brainstorm", at: 1 }, { session: "c1", title: " ", kind: "brainstorm", at: 1 }])).toEqual([]);
  });
  it("draws rows that open the session, and says what to do when there are none", () => {
    const w = lastWidget(withLast(null, open("c1", "Names for the fair"), 5), 9);
    expect(checkWidgetData(w)).toBeNull();
    expect(w.kind === "list" && parseParams(w.items[0]!.open.params)).toEqual({ session: "c1", title: "Names for the fair", kind: "brainstorm" });
    expect(checkWidgetData(lastWidget(null, 9))).toBeNull();
    expect(checkWidgetData(manifest.widgets[0]!.preview)).toBeNull();
  });
});
