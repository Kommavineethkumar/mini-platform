// @vitest-environment happy-dom
// The References side of "Sources in this note", over a note as the editor holds it: the list written, updated once the Reader
// knows more, taken back and copied; in BibTeX, and in a note that is view only.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), kv: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async (real) => ({
  ...(await real<typeof import("@mini/sdk")>()),
  mini: { invoke: mocks.invoke, kv: { get: async (k: string) => structuredClone(mocks.kv.get(k)), set: async (k: string, v: unknown) => { mocks.kv.set(k, structuredClone(v)); } } },
}));
import { useSourcesPanel } from "../src/sources/useSourcesPanel";

const NOTE = "Reading\n\n> one\n\n> — Source: [Ring buffers](https://docs.example/ring) · via Browser\n\n> two\n\n> — Source: Attention · papers/attention.pdf, page 3 · via Reader";
const RING = "- *Ring buffers*. (n.d.). docs.example. https://docs.example/ring";
const host = document.createElement("div");
document.body.append(host);
const writeText = vi.fn(async (_t: string) => {});
let text = NOTE;
const ref = { current: null };
function Editor({ fixed = false }: { fixed?: boolean }) {
  const [draft, setDraft] = useState(text);
  text = draft;
  const p = useSourcesPanel({ sel: { kind: "note", id: "n_1" }, draft, text: draft, taRef: ref, previewRef: ref, composition: ref, fixed, previewing: false, onInput: setDraft, onOpen: vi.fn() });
  return <><button type="button" id="go" onClick={p.start}>go</button>{p.sheet}</>;
}
const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const sheet = () => document.querySelector<HTMLElement>(".mini-sheet");
const button = (name: string) => [...(sheet()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => { await act(async () => { const b = button(name); if (!b) throw new Error(`${name} is not there`); b.click(); }); await settle(); };
const show = async (fixed = false) => { await act(async () => { render(<Editor fixed={fixed} />, host); }); await act(async () => { host.querySelector<HTMLButtonElement>("#go")?.click(); }); await press("References"); };
const says = (details: object | null) => mocks.invoke.mockResolvedValue({ status: "ok", output: { documents: details ? [{ path: "papers/attention.pdf", details }] : [] } });
const style = async (v: string) => { await act(async () => { const s = sheet()?.querySelector("select"); if (s) { s.value = v; s.dispatchEvent(new Event("change", { bubbles: true })); } }); await settle(); };

beforeEach(() => {
  text = NOTE; mocks.kv.clear(); vi.clearAllMocks();
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  says({ title: "Attention is all you need", authors: ["Ashish Vaswani"], year: "2017" });
});
afterEach(() => render(null, host));

describe("References", () => {
  it("asks the Reader for the note's PDFs only once it is looked at, and writes the list with what it says", async () => {
    await act(async () => { render(<Editor />, host); }); await act(async () => { host.querySelector<HTMLButtonElement>("#go")?.click(); });
    expect(mocks.invoke).not.toHaveBeenCalled();
    await press("References");
    expect(mocks.invoke).toHaveBeenCalledWith("reader.cite.details.v1", { paths: ["papers/attention.pdf"] }, { waitMs: 0 });
    expect([...(sheet()?.querySelectorAll(".refs-list li") ?? [])].map((l) => l.textContent)).toEqual(["Ring buffers. (n.d.). docs.example. https://docs.example/ring", "Vaswani, A. (2017). Attention is all you need."]);
    expect(sheet()?.querySelector(".refs-hint")?.textContent).toContain("One source is missing an author or a year.");
    await press("Add a reference list");
    expect(text).toBe(`${NOTE}\n\n## References\n\n${RING}\n- Vaswani, A. (2017). *Attention is all you need*.`);
    expect(button("Add a reference list") ?? button("Update the reference list")).toBeUndefined();
    await press("Undo");
    expect(text).toBe(NOTE);
  });
  it("updates it in place when the details were corrected in the Reader, and in another style", async () => {
    says(null);
    await show(); await press("Add a reference list");
    expect(text).toContain("- *Attention*. (n.d.).");
    says({ title: "Attention is all you need", authors: ["Ashish Vaswani"], year: "2017" });
    await act(async () => { window.dispatchEvent(new Event("focus")); }); await settle();
    await press("Update the reference list");
    expect(text).toContain("- Vaswani, A. (2017). *Attention is all you need*.");
    expect(text).not.toContain("- *Attention*. (n.d.).");
    await style("chicago"); await press("Update the reference list");
    expect(text.match(/## References/g)).toHaveLength(1);
    expect(text).toContain("- Vaswani, Ashish. 2017. “Attention is all you need.”");
    expect(mocks.kv.get("references")).toMatchObject({ style: "chicago" });
    expect(JSON.stringify([...mocks.kv])).not.toContain("Attention");
  });
  it("copies the list as plain words; BibTeX is copied, and not written in the note", async () => {
    await show(); await press("Copy references");
    expect(writeText).toHaveBeenLastCalledWith("Ring buffers. (n.d.). docs.example. https://docs.example/ring\nVaswani, A. (2017). Attention is all you need.");
    await style("bibtex");
    expect(button("Add a reference list")).toBeUndefined();
    await press("Copy references");
    expect(writeText.mock.lastCall?.[0]).toMatch(/^@misc\{ring,[\s\S]*\}\n\n@misc\{vaswani2017attention,/);
  });
  it("in a note that is view only it is copied, and nothing offers to write", async () => {
    await show(true);
    expect(button("Copy references")).toBeTruthy();
    expect(button("Add a reference list")).toBeUndefined();
    expect(text).toBe(NOTE);
  });
});
