import { describe, expect, it } from "vitest";
import { buildPeek, peekNote, peekView } from "../src/core/peek";
import { preview } from "../src/core/views";
import { Session } from "../src/core/session";

const peek = async (s: Session, value: unknown) => { const v = peekView(s.views.viewsFor(value)); return v && (await buildPeek(v, value)); };
const run = async (s: Session, src: string) => { const r = (await s.run(src)).result; if (!r.ok) throw new Error(r.error.message); return r.value; };

describe("a result at a glance", () => {
  it("is the table of records, the chart of named numbers, or what the script drew", async () => {
    const s = new Session();
    expect((await peek(s, [{ a: 1 }]))?.kind).toBe("table");
    expect((await peek(s, { mon: 3, tue: 5 }))?.kind).toBe("bars");
    const drawn = await run(s, 'bars([["a", 1], ["b", 2]], (x) => x[1], (x) => x[0])');
    expect(await peek(s, drawn)).toMatchObject({ kind: "bars", items: [{ label: "a", n: 1 }, { label: "b", n: 2 }] });
    expect(s.views.viewsFor(drawn)[0]?.title).toBe("Drawing");
    expect(preview(drawn)).toBe("Bar chart (2)");
  });
  it("is the person's own view first, and nothing for a value one line says", async () => {
    const s = new Session();
    await s.saveTool({ id: "mine", title: "Mine", enabled: true, source: 'defineView({ title: "Mine", when: (v) => Array.isArray(v), build: (v) => list(v, (x) => x.a) })' });
    expect(await peek(s, [{ a: 1 }, { a: 2 }])).toMatchObject({ kind: "list", rows: [{ label: "1" }, { label: "2" }] });
    expect(await peek(s, 42)).toBeUndefined();
    expect(await peek(s, { kind: "bars" })).toBeUndefined(); // looks like a drawing, but isn't one
    await s.saveTool({ id: "mine", title: "Mine", enabled: true, source: 'defineView({ title: "Mine", build: (v) => v.no.such })' });
    expect(await peek(s, [{ a: 1 }])).toBeUndefined();
  });
  it("says how much of it shows", async () => {
    const s = new Session();
    const of = async (n: number) => peekNote((await peek(s, Array.from({ length: n }, (_, i) => ({ i }))))!);
    expect([await of(5), await of(60), await of(3000)]).toEqual(["", "First 5 of 60 rows", "First 5 of 3,000 rows"]);
  });
});
