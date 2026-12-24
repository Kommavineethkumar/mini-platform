// @vitest-environment happy-dom
// "Citation" in the Properties sheet, rendered for real: the reference in each style, what is missing, and the details a person
// corrects, with input that does not read and a save that fails.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { useState } from "preact/hooks";
import { formatCitation, type CiteDetails, type CiteStyle } from "@mini/sdk/cite";
import { CiteSection } from "../src/cite/CiteSection";
import type { CiteApi } from "../src/cite/useCite";

const host = document.createElement("div");
document.body.append(host);
afterEach(() => render(null, host));

const copy = vi.fn(), save = vi.fn<(d: CiteDetails | null) => Promise<boolean>>(async () => true);
function Harness({ found, keeps = true, madeIn, given }: { found: CiteDetails; keeps?: boolean; madeIn?: string; given?: boolean }) {
  const [style, setStyle] = useState<CiteStyle>("apa"), [own, setOwn] = useState<CiteDetails | null>(null), details = own ?? found;
  const api: CiteApi = { details, own: !!own, given: !!given && !own, keeps, madeIn, style, setStyle, save: async (d) => { const ok = await save(d); if (ok) setOwn(d); return ok; }, text: () => formatCitation(details, style) };
  return <CiteSection api={api} onCopy={copy} />;
}
const show = async (found: CiteDetails, more: { keeps?: boolean; madeIn?: string; given?: boolean } = {}) => { await act(async () => { render(<Harness key={Math.random()} found={found} {...more} />, host); }); };
const button = (t: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === t);
const press = async (t: string) => { await act(async () => { const b = button(t); if (!b) throw new Error(`${t} is not there`); b.click(); }); await act(async () => { await Promise.resolve(); }); };
const field = (label: string) => { const l = [...host.querySelectorAll("label")].find((x) => x.textContent === label); return host.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[id="${l?.htmlFor}"]`); };
const type = async (label: string, v: string) => { const f = field(label); if (!f) throw new Error(`${label} is not there`); await act(async () => { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("Citation in Properties", () => {
  it("shows the reference, in the style that is chosen, and copies it", async () => {
    await show({ title: "Tides", authors: ["Ann Lee"], year: "2019" });
    expect(host.querySelector(".cite-text")?.textContent).toBe("Lee, A. (2019). Tides.");
    expect(host.querySelector(".cite-hint")).toBeNull();
    const pick = host.querySelector("select");
    expect(pick?.getAttribute("aria-label")).toBe("Citation style");
    await act(async () => { if (pick) { pick.value = "chicago"; pick.dispatchEvent(new Event("change", { bubbles: true })); } });
    expect(host.querySelector(".cite-text")?.textContent).toBe("Lee, Ann. 2019. “Tides.”");
    await press("Copy citation");
    expect(copy).toHaveBeenCalledOnce();
  });
  it("says what the PDF does not, and takes the person's own details", async () => {
    save.mockClear();
    await show({ title: "Tides" }, { madeIn: "2017" });
    expect(host.querySelector(".cite-hint")?.textContent).toBe("The PDF does not say its author or year. You can add them.");
    await press("Edit details");
    expect(document.activeElement).toBe(field("Title"));
    expect(host.textContent).toContain("This file was made in 2017. The work may be older.");
    expect(button("Use what the PDF says")).toBeUndefined();
    await type("Authors", "Ann Lee\n\nRay, Bob\n"); await type("Year", "2018");
    await press("Save details");
    expect(save).toHaveBeenCalledExactlyOnceWith({ title: "Tides", authors: ["Ann Lee", "Ray, Bob"], year: "2018" });
    expect(host.querySelector(".cite-text")?.textContent).toBe("Lee, A., & Ray, B. (2018). Tides.");
    await press("Edit details"); await press("Use what the PDF says");
    expect(save).toHaveBeenLastCalledWith(null);
    expect(host.querySelector(".cite-text")?.textContent).toBe("Tides. (n.d.).");
  });
  it("says when the details come from a file of references, and goes back to the PDF's own", async () => {
    save.mockClear();
    await show({ title: "Tides", year: "2019" }, { given: true });
    expect([...host.querySelectorAll(".cite-hint")].map((x) => x.textContent)).toEqual(["There is no author yet.", "These details come from the references file you brought in."]);
    await press("Edit details"); await press("Use what the PDF says");
    expect(save).toHaveBeenCalledExactlyOnceWith(null);
  });
  it("saves nothing that does not read, says so by the field, and says when a save failed", async () => {
    save.mockClear();
    await show({ title: "Tides" }, { keeps: false });
    await press("Edit details");
    expect(host.textContent).toContain("your changes last until you close it");
    await type("Year", "soon"); await type("DOI", "abc"); await type("Web address", "javascript:alert(1)");
    await press("Save details");
    expect(save).not.toHaveBeenCalled();
    expect([...host.querySelectorAll('[role="alert"]')].map((e) => e.textContent)).toEqual(["Write the year in digits, like 2019.", "A DOI starts with 10, like 10.1000/182.", "Write the whole address, starting with https://."]);
    await type("Year", ""); await type("DOI", "https://doi.org/10.1000/182"); await type("Web address", "");
    save.mockResolvedValueOnce(false);
    await press("Save details");
    expect(save).toHaveBeenCalledExactlyOnceWith({ title: "Tides", doi: "10.1000/182" });
    expect(host.textContent).toContain("Couldn’t save the details. Try again.");
    await press("Cancel");
    expect(host.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(button("Edit details"));
  });
});
