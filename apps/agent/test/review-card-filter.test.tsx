// @vitest-environment happy-dom
// AGT-06: the review report's count chips ("1 critical · 2 warnings · 3 suggestions") filter its findings.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReviewReport } from "../src/core/types";
import { ReviewCard, filterLine, severityCount } from "../src/ui/PlanReviewCards";

const must = <T,>(value: T | null | undefined, what = "element"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

const review: ReviewReport = {
  summary: "",
  verdict: "changes_requested",
  createdAt: 1,
  findings: [
    { id: "s1", severity: "suggestion", title: "Name the helper", body: "" },
    { id: "w1", severity: "warning", title: "Unchecked null", body: "", fixPrompt: "Check for null." },
    { id: "c1", severity: "critical", title: "Secret in the log", body: "", fixPrompt: "Drop the secret." },
    { id: "s2", severity: "suggestion", title: "Shorter loop", body: "" },
    { id: "w2", severity: "warning", title: "Slow query", body: "" },
    { id: "s3", severity: "suggestion", title: "Split the file", body: "" },
  ],
};

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const chips = () => [...root.querySelectorAll<HTMLButtonElement>("button.review-count")];
const chip = (text: string) => {
  const hit = chips().find((b) => b.textContent?.trim() === text);
  if (!hit) throw new Error(`No chip ${text}`);
  return hit;
};
const titles = () => [...root.querySelectorAll(".review-finding")].map((li) => li.querySelector("div:nth-child(2)")?.textContent);
const status = () => root.querySelector(".review-counts [role=status]")?.textContent;

describe("review count chips", () => {
  it("names each count with the shipped severity, most severe first, in a named group", async () => {
    await act(() => render(<ReviewCard review={review} />, root));
    expect(chips().map((b) => b.textContent?.trim())).toEqual(["1 critical", "2 warnings", "3 suggestions"]);
    expect(root.querySelector('.review-counts [role="group"]')?.getAttribute("aria-label")).toBe("Show findings by severity");
    expect(chips().every((b) => b.getAttribute("aria-pressed") === "false")).toBe(true);
    expect(titles()).toHaveLength(6);
    expect(status()).toBe("Showing all 6 findings.");
  });

  it("a chip shows only its severity; pressing it again, or Show all, shows every finding", async () => {
    await act(() => render(<ReviewCard review={review} />, root));
    await act(() => chip("2 warnings").click());
    expect(chip("2 warnings").getAttribute("aria-pressed")).toBe("true");
    expect(titles()).toEqual(["Unchecked null", "Slow query"]);
    expect(status()).toBe("Showing 2 warnings of 6 findings.");
    expect(root.querySelector(".review-findings")?.getAttribute("aria-label")).toBe("Findings: warnings");

    await act(() => chip("3 suggestions").click());
    expect(chip("2 warnings").getAttribute("aria-pressed")).toBe("false");
    expect(titles()).toEqual(["Name the helper", "Shorter loop", "Split the file"]);

    await act(() => chip("3 suggestions").click());
    expect(titles()).toHaveLength(6);

    await act(() => chip("1 critical").click());
    expect(titles()).toEqual(["Secret in the log"]);
    const all = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Show all");
    if (!all) throw new Error("No Show all");
    await act(() => all.click());
    expect(titles()).toHaveLength(6);
    expect(root.querySelector(".review-show-all")).toBeNull();
  });

  it("arrow keys, Home and End move focus along the chips", async () => {
    await act(() => render(<ReviewCard review={review} />, root));
    const row = root.querySelector<HTMLElement>(".review-counts");
    const key = (k: string) => act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true })); });
    chips()[0]?.focus();
    await key("ArrowRight");
    expect(document.activeElement).toBe(chips()[1]);
    await key("End");
    expect(document.activeElement).toBe(chips()[2]);
    await key("ArrowRight");
    expect(document.activeElement).toBe(chips()[0]);
    await key("ArrowLeft");
    expect(document.activeElement).toBe(chips()[2]);
    await key("Home");
    expect(document.activeElement).toBe(chips()[0]);
    expect(row?.contains(document.activeElement)).toBe(true);
  });

  it("leaves modified, composing and already handled keys outside the severity filter", async () => {
    const applyFix = vi.fn();
    await act(() => render(<ReviewCard review={review} onApplyFix={applyFix} />, root));
    const warnings = chip("2 warnings");
    await act(() => warnings.click());
    warnings.focus();
    const key = (init: KeyboardEventInit) => new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    const legacyComposition = key({ key: "ArrowLeft" });
    Object.defineProperty(legacyComposition, "keyCode", { value: 229 });
    const handled = key({ key: "ArrowRight" });
    handled.preventDefault();

    for (const event of [
      key({ key: "End", ctrlKey: true }),
      key({ key: "ArrowUp", metaKey: true }),
      key({ key: "ArrowLeft", altKey: true }),
      key({ key: "Home", shiftKey: true }),
      key({ key: "ArrowRight", isComposing: true }),
      legacyComposition,
      handled,
    ]) {
      const alreadyHandled = event.defaultPrevented;
      await act(() => { warnings.dispatchEvent(event); });
      expect(event.defaultPrevented).toBe(alreadyHandled);
      expect(document.activeElement).toBe(warnings);
    }

    const end = key({ key: "End" });
    await act(() => { warnings.dispatchEvent(end); });
    expect(end.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(chip("3 suggestions"));
    expect(warnings.getAttribute("aria-pressed")).toBe("true");
    expect(titles()).toEqual(["Unchecked null", "Slow query"]);
    expect(applyFix).not.toHaveBeenCalled();
  });

  it("keeps keyboard focus in the filter row when Show all removes itself", async () => {
    await act(() => render(<ReviewCard review={review} />, root));
    const warnings = chip("2 warnings");
    await act(() => warnings.click());
    const all = must(root.querySelector<HTMLButtonElement>(".review-show-all"));
    all.focus();
    expect(document.activeElement).toBe(all);
    await act(() => all.click());
    expect(root.querySelector(".review-show-all")).toBeNull();
    expect(titles()).toHaveLength(6);
    expect(warnings.getAttribute("aria-pressed")).toBe("false");
    expect(document.activeElement === warnings).toBe(true);
    await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(document.activeElement).toBe(chip("3 suggestions"));
  });

  it("does not move focus from a control outside the review when clearing a filter", async () => {
    const other = must(root.parentElement).appendChild(document.createElement("input"));
    try {
      await act(() => render(<ReviewCard review={review} />, root));
      await act(() => chip("2 warnings").click());
      other.focus();
      const all = must(root.querySelector<HTMLButtonElement>(".review-show-all"));
      await act(() => all.click());
      expect(titles()).toHaveLength(6);
      expect(document.activeElement === other).toBe(true);
    } finally { other.remove(); }
  });

  it("a filtered finding still asks for its own fix, labelled Ask for the fix", async () => {
    const fix = vi.fn();
    await act(() => render(<ReviewCard review={review} onApplyFix={fix} />, root));
    await act(() => chip("1 critical").click());
    const ask = root.querySelector<HTMLButtonElement>('[aria-label="Ask for the fix: Secret in the log"]');
    expect(ask?.textContent?.trim()).toBe("Ask for the fix");
    await act(() => ask?.click());
    expect(fix).toHaveBeenCalledExactlyOnceWith("Drop the secret.");
    await act(() => chip("1 critical").click());
    expect(root.querySelector('[aria-label="Ask for the fix: Secret in the log"]')).toBeNull();
    expect(root.querySelector('[aria-label="Ask for the fix: Unchecked null"]')).not.toBeNull();
  });

  it.each(["chip", "show all", "outside", "empty"] as const)("keeps focus predictable when the selected severity disappears: %s", async where => {
    const outside = document.body.appendChild(document.createElement("input"));
    try {
      await act(() => render(<ReviewCard review={review} />, root));
      const critical = chip("1 critical");
      await act(() => critical.click());
      const all = root.querySelector<HTMLButtonElement>(".review-show-all")!;
      const from = where === "outside" ? outside : where === "show all" ? all : critical;
      from.focus();
      expect(document.activeElement).toBe(from);
      const findings = where === "empty" ? [] : review.findings.filter(f => f.severity !== "critical");
      await act(() => render(<ReviewCard review={{ ...review, findings }} />, root));
      expect(root.querySelector(".review-show-all")).toBeNull();
      expect(titles()).toHaveLength(findings.length);
      expect(chips().every(b => b.getAttribute("aria-pressed") === "false")).toBe(true);
      expect(document.activeElement).toBe(where === "empty" ? root.querySelector(".review-card")
        : where === "outside" ? outside : chip("2 warnings"));
    } finally { outside.remove(); }
  });

  it("retires a severity filter instead of reviving it when the severity comes back", async () => {
    await act(() => render(<ReviewCard review={review} />, root));
    await act(() => chip("1 critical").click());
    await act(() => render(<ReviewCard review={{ ...review, findings: review.findings.filter((f) => f.severity !== "critical") }} />, root));
    expect(titles()).toHaveLength(5);
    expect(chips().map((b) => b.textContent?.trim())).toEqual(["2 warnings", "3 suggestions"]);
    await act(() => render(<ReviewCard review={review} />, root));
    expect(titles()).toHaveLength(6);
    expect(chips().some(b => b.getAttribute("aria-pressed") === "true")).toBe(false);
    await act(() => chip("1 critical").click());
    expect(titles()).toHaveLength(1);
  });

  it("says counts and the filter line in words", () => {
    expect(severityCount("critical", 1)).toBe("1 critical");
    expect(severityCount("warning", 1)).toBe("1 warning");
    expect(severityCount("praise", 2)).toBe("2 praise");
    expect(filterLine(null, 1, 1)).toBe("Showing all 1 finding.");
    expect(filterLine("suggestion", 3, 6)).toBe("Showing 3 suggestions of 6 findings.");
  });
});
