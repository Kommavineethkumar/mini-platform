import { describe, expect, it } from "vitest";
import { citesOf, searchNotes, snippetFor, type Note } from "../src/core";

function makeNotes(count: number, bodyLines: number): Note[] {
  const out: Note[] = [];
  const base = 1_700_000_000_000;
  const filler = Array.from(
    { length: bodyLines },
    (_, j) =>
      `- Bullet item ${j} with **bold**, _italic_, \`code_${j}\`, and a [link](https://example.com/${j}) describing architectural details.`,
  ).join("\n");
  for (let i = 0; i < count; i++) {
    const hasNeedle = i % 10 === 0;
    const text =
      `# Architecture Note ${i}\n\n` +
      (hasNeedle ? `Target phrase: submicrosecond latency budget for note ${i}.\n` : "") +
      filler +
      `\nSee [[Architecture Note ${(i + 1) % count}]] and [[Architecture Note ${(i + 7) % count}]] and [[Architecture Note ${(i + 13) % count}]].\n`;
    out.push({
      id: `n_${i}`,
      text,
      pinned: i < 20,
      createdAt: base - i * 1000,
      updatedAt: base - i * 500,
    });
  }
  return out;
}

describe("notes perf baseline & regression guard", () => {
  it("benchmarks searchNotes across 200 large markdown notes", () => {
    const notes = makeNotes(200, 120);
    // Warmup
    searchNotes(notes, "submicrosecond latency", 50);

    const runs = 5;
    const t0 = performance.now();
    let hits = 0;
    for (let r = 0; r < runs; r++) {
      hits += searchNotes(notes, "submicrosecond latency", 50).length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(
      JSON.stringify({
        bench: "notes.searchNotes_200x120lines",
        runs,
        totalMs: +elapsedMs.toFixed(2),
        msPerSearch: +(elapsedMs / runs).toFixed(3),
        hits: hits / runs,
      }),
    );
    expect(hits / runs).toBe(20);
    expect(elapsedMs / runs).toBeLessThan(25);
  });

  it("benchmarks snippetFor on 200-line markdown note", () => {
    const note = makeNotes(1, 200)[0];
    if (!note) throw new Error("missing note fixture");
    const terms = ["submicrosecond", "latency"];
    snippetFor(note.text, terms);

    const runs = 100;
    const t0 = performance.now();
    let len = 0;
    for (let r = 0; r < runs; r++) {
      len += snippetFor(note.text, terms).length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(
      JSON.stringify({
        bench: "notes.snippetFor_200lines",
        runs,
        totalMs: +elapsedMs.toFixed(2),
        usPerCall: +((elapsedMs * 1000) / runs).toFixed(2),
        len,
      }),
    );
    expect(len).toBeGreaterThan(0);
    expect((elapsedMs * 1000) / runs).toBeLessThan(250);
  });

  it("benchmarks citesOf across 500 notes", () => {
    const notes = makeNotes(500, 10);
    const first = notes[0];
    if (!first) throw new Error("missing first note");
    citesOf(first, notes);

    const t0 = performance.now();
    let links = 0;
    for (let i = 0; i < 100; i++) {
      const target = notes[i];
      if (target) links += citesOf(target, notes).length;
    }
    const elapsedMs = performance.now() - t0;
    console.log(
      JSON.stringify({
        bench: "notes.citesOf_500notes_x100",
        totalMs: +elapsedMs.toFixed(2),
        usPerCall: +((elapsedMs * 1000) / 100).toFixed(2),
        links,
      }),
    );
    expect(links).toBe(300);
    expect((elapsedMs * 1000) / 100).toBeLessThan(150);
  });
});
