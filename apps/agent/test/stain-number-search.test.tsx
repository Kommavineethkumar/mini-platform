// @vitest-environment happy-dom
// Stain, round two hundred and seventy-two: the full output viewer's search, opened where card and routing numbers are
// masked, finds a line by the words it shows ("card •••• 4242"), as well as by a number's full digits as stored, as
// Activity's search does since round two hundred and sixty-six. The search reads the output as stored and returns it as
// stored (`readStepOutput`'s `alsoShown`); the viewer shows each matching line masked, as before. A line found by the digits
// it hides marks none of them. Not masked, the search is as before. The stored output is never changed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { digitsMasked } from "../src/core/stain-number";
import { readStepOutput } from "../src/core/output-spill";
import type { KvStore } from "../src/core/types";
import { linesMasked } from "../src/ui/numbersShown";
import { OutputViewer } from "../src/ui/run/OutputViewer";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

const OUTPUT = [
  "first line",
  "paid card 4242 4242 4242 4242 for the ferry",
  "routing 021000021 for payroll",
  "order 1234, version 1.2.3",
  "charged 5555-5555-5555-4444 twice",
].join("\n");
const REF = "out:r1:s1";
const kvOf = (text: string) => {
  const set = vi.fn(async () => {});
  const kv: KvStore = { get: async <T,>() => text as T, set, delete: async () => {} };
  return Object.assign(kv, { set });
};
const grep = async (text: string, q: string, shown?: (line: string) => string) =>
  must(await readStepOutput(kvOf(text), REF, { grep: q, literalGrep: true, ...(shown ? { alsoShown: shown } : {}) }), "result");

describe("readStepOutput's alsoShown", () => {
  it("finds a line by the words the viewer shows, and returns it as stored", async () => {
    const r = await grep(OUTPUT, "card •••• •••• •••• 4242 for", linesMasked);
    expect(r.matches).toBe(1);
    expect(r.text).toBe("2: paid card 4242 4242 4242 4242 for the ferry");
    expect((await grep(OUTPUT, "ROUTING ••••••021", linesMasked)).text).toBe("3: routing 021000021 for payroll");
    expect((await grep(OUTPUT, "••••-••••-••••-4444", linesMasked)).text).toBe("5: charged 5555-5555-5555-4444 twice");
  });

  it("still finds a line by a number's full digits as stored, and every other word as before", async () => {
    expect((await grep(OUTPUT, "4242 4242 4242 4242", linesMasked)).text).toBe("2: paid card 4242 4242 4242 4242 for the ferry");
    expect((await grep(OUTPUT, "021000021", linesMasked)).text).toBe("3: routing 021000021 for payroll");
    expect((await grep(OUTPUT, "version 1.2.3", linesMasked)).text).toBe("4: order 1234, version 1.2.3");
    expect((await grep(OUTPUT, "4242", linesMasked)).matches).toBe(1);
    expect((await grep(OUTPUT, "nothing here", linesMasked)).matches).toBe(0);
  });

  it("without it, the masked words find nothing, as before", async () => {
    expect((await grep(OUTPUT, "card •••• •••• •••• 4242")).matches).toBe(0);
    expect((await grep(OUTPUT, "4242 4242 4242 4242")).matches).toBe(1);
  });

  it("places a long line's window on the match found as shown, look-alike digits included", async () => {
    const long = `${"a".repeat(1200)} card 4242 4242 4242 4242 end ${"b".repeat(1200)}`;
    const r = await grep(`x\n${long}`, "card •••• •••• •••• 4242 end", linesMasked);
    expect(r.matches).toBe(1);
    expect(r.text).toContain("card 4242 4242 4242 4242 end");
    expect(r.text.length).toBeLessThanOrEqual("2: ".length + 500);
    // Digits written with two code units each are hidden as one: the window still lands on the match.
    const wide = "𝟒𝟐𝟒𝟐 𝟒𝟐𝟒𝟐 𝟒𝟐𝟒𝟐 𝟒𝟐𝟒𝟐";
    const shown = digitsMasked(`pay ${wide} now`);
    expect(shown).toBe("pay •••• •••• •••• 𝟒𝟐𝟒𝟐 now");
    const astral = await grep(`x\n${"a".repeat(1200)} pay ${wide} now ${"b".repeat(1200)}`, "pay •••• •••• •••• 𝟒𝟐𝟒𝟐 now", linesMasked);
    expect(astral.matches).toBe(1);
    expect(astral.text).toContain(`pay ${wide} now`);
  });
});

// ---------------------------------------------------------------- the viewer

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const s of document.querySelectorAll("[role=dialog]")) s.remove();
  vi.restoreAllMocks();
});
const settle = async (ms = 20) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
async function search(value: string) {
  const input = must(document.querySelector<HTMLInputElement>('input[type="search"]'), "search");
  await act(() => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle(250);
}
const hits = () => [...document.querySelectorAll<HTMLElement>(".out-match .t")].map((h) => h.textContent ?? "");
const marks = () => [...document.querySelectorAll<HTMLElement>(".out-match mark.out-hit")].map((m) => m.textContent ?? "");
/** Every digit run a number above is written with, none of which may be shown. */
const FULL = ["4242 4242", "021000021", "5555-5555"];
const noneShown = (what: string) => {
  const all = [document.body.textContent ?? "", ...[...document.body.querySelectorAll("[title],[aria-label]")].flatMap((el) => [el.getAttribute("title") ?? "", el.getAttribute("aria-label") ?? ""])].join("\n");
  for (const full of FULL) if (!what.includes(full)) expect(all, `${what}: ${full}`).not.toContain(full);
};

describe("the full output viewer's search, masked", () => {
  it("finds a line by the words it shows and marks them", async () => {
    const kv = kvOf(OUTPUT);
    await act(() => render(<OutputViewer store={kv} outputRef={REF} title="Pay" masked onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
    await search("card •••• •••• •••• 4242");
    await vi.waitFor(() => expect(hits()).toEqual(["paid card •••• •••• •••• 4242 for the ferry"]));
    expect(marks()).toEqual(["card •••• •••• •••• 4242"]);
    noneShown("shown words");
    await search("routing ••••••021");
    await vi.waitFor(() => expect(hits()).toEqual(["routing ••••••021 for payroll"]));
    expect(kv.set).not.toHaveBeenCalled();
  });

  it("finds a line by a number's full digits, shows it masked and marks none of the digits it hides", async () => {
    await act(() => render(<OutputViewer store={kvOf(OUTPUT)} outputRef={REF} title="Pay" masked onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
    await search("4242 4242 4242 4242");
    await vi.waitFor(() => expect(hits()).toEqual(["paid card •••• •••• •••• 4242 for the ferry"]));
    expect(marks()).toEqual([]);
    noneShown("4242 4242");
    await search("4242");
    await vi.waitFor(() => expect(marks()).toEqual(["4242"]));
  });
});

describe("the full output viewer's search, not masked", () => {
  it("finds by the stored text only, as before", async () => {
    await act(() => render(<OutputViewer store={kvOf(OUTPUT)} outputRef={REF} title="Pay" onClose={() => {}} />, root));
    await vi.waitFor(() => expect(document.querySelector(".out-text")).not.toBeNull());
    await search("4242 4242 4242 4242");
    await vi.waitFor(() => expect(hits()).toEqual(["paid card 4242 4242 4242 4242 for the ferry"]));
    await search("card •••• •••• •••• 4242");
    await vi.waitFor(() => expect(document.body.textContent).toContain("No matches"));
    expect(hits()).toEqual([]);
  });
});
