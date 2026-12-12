// @vitest-environment happy-dom
// Stain in the Editor (round seventy-nine): what the shell's word keeps, where a value counts as a whole copy (as Notes reads
// it), the code view's one line, and the Markdown Preview's marks. The text is never changed.
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { renderMarkdown } from "../src/markdown";
import { MAX_LINE_SCAN, MAX_STAINS, STAIN_COMMAND, cleanStains, stainLab, stainLine, stainLineOf, stainParts, stainWords, watchStain, type StainMark } from "../src/stainMarks";

const SITE = "harbourferries.example";
const ADDR: StainMark = { value: "pay@harbourferries.example", origin: SITE };
const LINK: StainMark = { value: "https://harbourferries.example/pay", origin: SITE };
const AMOUNT: StainMark = { value: "€22", origin: "fares.example" };
const WORDS = "From harbourferries.example: the Agent wrote this here from a web page.";

describe("the shell's word", () => {
  afterEach(() => { stainLab.set([]); });

  it("keeps well-formed values once each, at most MAX_STAINS, and follows on and off", () => {
    expect(cleanStains([ADDR, { value: "PAY@harbourferries.example", origin: SITE }, AMOUNT, { value: "a\nb@c.example", origin: SITE }, { value: "ok@site.example", origin: "Not A Host" }, 7])).toEqual([ADDR, AMOUNT]);
    expect(cleanStains(Array.from({ length: MAX_STAINS + 5 }, (_, i) => ({ value: `p${i}@site.example`, origin: SITE })))).toHaveLength(MAX_STAINS);
    let fn: ((cmd: { name: string; args?: unknown }) => void) | undefined;
    const stop = watchStain({ on: (_ev, f) => { fn = f; return () => { fn = undefined; }; } });
    fn?.({ name: "labs.gravity", args: { on: true } });
    expect(stainLab.marks).toEqual([]);
    fn?.({ name: STAIN_COMMAND, args: { on: true, values: [ADDR] } });
    expect(stainLab.marks).toEqual([ADDR]);
    fn?.({ name: STAIN_COMMAND, args: { on: false, values: [ADDR] } });
    expect(stainLab.marks).toEqual([]);
    stop();
    expect(fn).toBeUndefined();
  });
});

describe("whole copies, as Notes reads them", () => {
  it("marks an address case-blind, never a longer word that holds it, the longer of two overlapping, and keeps the text", () => {
    const text = `Pay PAY@harbourferries.example, not xpay@harbourferries.example; ${LINK.value} or €220 or €22.`;
    const parts = stainParts(text, [ADDR, LINK, AMOUNT]);
    expect(parts.map((p) => (typeof p === "string" ? p : p.text)).join("")).toBe(text);
    expect(parts.filter((p) => typeof p !== "string")).toEqual([
      { text: "PAY@harbourferries.example", origin: SITE }, { text: LINK.value, origin: SITE }, { text: "€22", origin: "fares.example" },
    ]);
    const host: StainMark = { value: "harbourferries.example", origin: "other.example" };
    expect(stainParts(`Go to ${LINK.value} now`, [host, LINK]).filter((p) => typeof p !== "string")).toEqual([{ text: LINK.value, origin: SITE }]);
    expect(stainWords(SITE)).toBe(WORDS);
  });
});

describe("the code view's line", () => {
  it("names how many values and their sites, and none for a file with no copy", () => {
    expect(stainLineOf("const to = 'pay@harbourferries.example';\nfetch('https://harbourferries.example/pay')", [ADDR, LINK])).toBe("2 values here came from web pages: harbourferries.example");
    expect(stainLineOf("fare = €22 # pay@harbourferries.example", [ADDR, AMOUNT])).toBe("2 values here came from web pages: harbourferries.example and fares.example");
    expect(stainLine([ADDR])).toBe("1 value here came from a web page: harbourferries.example");
    expect(stainLine([ADDR, AMOUNT, { value: "x@third.example", origin: "third.example" }])).toBe("3 values here came from web pages: harbourferries.example, fares.example and 1 more");
    expect(stainLineOf("nothing here", [ADDR])).toBeUndefined();
    expect(stainLineOf("pay@harbourferries.example", [])).toBeUndefined();
    // A very long file is looked through only so far for the line.
    expect(stainLineOf(`${"x ".repeat(MAX_LINE_SCAN / 2)} pay@harbourferries.example`, [ADDR])).toBeUndefined();
  });
});

describe("the Markdown Preview's marks", () => {
  const host = document.createElement("div");
  afterEach(() => { render(null, host); });
  const show = (src: string, stain?: readonly StainMark[]) => { render(<div class="md">{renderMarkdown(src, stain ? { stain } : {})}</div>, host); return host; };
  const marks = () => [...host.querySelectorAll("mark.md-stain")] as HTMLElement[];
  const SRC = `# Ferry\n\nPay pay@harbourferries.example by Friday, see ${LINK.value}.\n\n- Ask \`PAY@harbourferries.example\` about [the fare](${LINK.value})\n\n\`\`\`\nTO=pay@harbourferries.example\n\`\`\`\n\nNot xpay@harbourferries.example.`;

  it("marks each whole copy with where it came from, a link staying a link, and the text reading as before", () => {
    const plain = show(SRC).textContent;
    show(SRC, [ADDR, LINK]);
    expect(host.textContent).toBe(plain);
    expect(marks().map((m) => m.textContent)).toEqual(["pay@harbourferries.example", LINK.value, "PAY@harbourferries.example", "pay@harbourferries.example"]);
    for (const m of marks()) {
      expect(m.getAttribute("title")).toBe(WORDS);
      expect(m.getAttribute("aria-description")).toBe(WORDS);
      expect(m.dataset.stainOrigin).toBe(SITE);
    }
    expect(marks()[1]?.closest("a")?.getAttribute("href")).toBe(LINK.value);
    expect(marks()[2]?.closest("code")).not.toBeNull();
    expect(marks()[3]?.closest("pre")).not.toBeNull();
    // The labelled link [the fare](…) keeps its label; only its text could be marked, and it does not hold the value.
    expect([...host.querySelectorAll("a")].map((a) => a.textContent)).toEqual([LINK.value, "the fare"]);
  });

  it("marks nothing without the shell's word", () => {
    show(SRC);
    expect(marks()).toEqual([]);
    show(SRC, []);
    expect(marks()).toEqual([]);
  });
});
