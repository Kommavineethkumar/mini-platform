// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { Durations, visibleDurations } from "../src/Durations";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

const presets = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `Preset ${i}`, minutes: 15 + i * 5 }));
const host = document.createElement("div"); document.body.append(host);
afterEach(() => { render(null, host); });

describe("visibleDurations", () => {
  it("shows every preset while they fit, and the chosen one always has a chip", () => {
    expect(visibleDurations(presets(5), 4).rest).toEqual([]);
    for (const n of [6, 9]) for (let index = 0; index < n; index++) {
      const { shown, rest } = visibleDurations(presets(n), index);
      expect(shown).toHaveLength(4); // four chips and the "More durations" button: five controls in the row
      expect(shown.some(s => s.i === index)).toBe(true);
      expect([...shown, ...rest].map(s => s.i).sort((a, b) => a - b)).toEqual([...Array(n).keys()]);
    }
  });
});

describe("Durations", () => {
  it("keeps five or fewer presets as plain chips", async () => {
    await act(() => { render(<Durations presets={presets(5)} index={0} disabled={false} onChoose={() => {}} />, host); });
    expect(host.querySelectorAll(".duration")).toHaveLength(5);
    expect(host.querySelector('[aria-label="More durations"]')).toBeNull();
  });

  it("folds the rest behind More durations and chooses from its menu", async () => {
    const onChoose = vi.fn();
    await act(() => { render(<Durations presets={presets(7)} index={0} disabled={false} onChoose={onChoose} />, host); });
    expect(host.querySelectorAll(".duration")).toHaveLength(4);
    const more = need(host.querySelector<HTMLButtonElement>('[aria-label="More durations"]'), "More durations");
    expect(more.getAttribute("aria-haspopup")).toBe("menu");
    await act(() => { more.click(); });
    const rows = [...document.querySelectorAll<HTMLButtonElement>('[role="menu"] [role="menuitem"]')];
    expect(rows.map(r => r.textContent)).toEqual([expect.stringContaining("Preset 4"), expect.stringContaining("Preset 5"), expect.stringContaining("Preset 6")]);
    await act(() => { need(rows[2], "third row").click(); });
    expect(onChoose).toHaveBeenCalledWith({ title: "Preset 6", minutes: 45 });
    expect(document.querySelector('[role="menu"]')).toBeNull();
  });

  it("gives the last chip to a chosen preset from the overflow", async () => {
    await act(() => { render(<Durations presets={presets(7)} index={6} disabled={false} onChoose={() => {}} />, host); });
    const chips = [...host.querySelectorAll(".duration")];
    expect(chips).toHaveLength(4);
    const last = need(chips[3], "last chip");
    expect(last.getAttribute("aria-pressed")).toBe("true");
    expect(last.getAttribute("title")).toBe("Preset 6");
  });
});
