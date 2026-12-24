// @vitest-environment happy-dom
// Tactile primitives in a real DOM: what they render, how the keyboard drives them, what assistive tech is told.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { readFileSync } from "node:fs";
import { IconSwapButton, MetricExplainer, ModelEffortSelector, ProgressRing, RewindScrubber, SetupChecklistCard, concentricRadius, type EffortLevel } from "./index";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

const mount = (vnode: any) => act(() => { render(vnode, root); });
const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s)! as T;
const qa = (s: string) => [...root.querySelectorAll<HTMLElement>(s)];
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const click = (el: Element) => act(() => { (el as HTMLElement).click(); });
const css = readFileSync("src/tactile.css", "utf8");

describe("concentricRadius", () => {
  it("is the inner radius plus the padding, never negative", () => {
    expect(concentricRadius(8, 4)).toBe(12);
    expect(concentricRadius(0, 6)).toBe(6);
    expect(concentricRadius(-2, -3)).toBe(0);
  });
});

describe("IconSwapButton", () => {
  it("has an accessible name and the same hit area as IconButton, resting icon showing", () => {
    mount(<IconSwapButton icon="copy" activeIcon="check" label="Copy link" activeLabel="Copied" />);
    const b = q<HTMLButtonElement>("button");
    expect(b.getAttribute("aria-label")).toBe("Copy link");
    expect(b.classList.contains("mk-swap-ib")).toBe(true);
    expect(b.dataset.state).toBe("idle");
    const [rest, act2] = qa(".mk-swap-icon");
    expect(rest!.dataset.on).toBe("1");
    expect(act2!.dataset.on).toBe("0");
    expect(css).toMatch(/\.mk-swap-ib\s*\{[^}]*min-width:\s*var\(--icon-hit\)[^}]*height:\s*var\(--icon-hit\)[^}]*border-radius:\s*var\(--r-sm\)/);
  });

  it("swaps on press, announces the active label, and resets after the default 1600 ms", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    mount(<IconSwapButton icon="copy" activeIcon="check" label="Copy" activeLabel="Copied" onClick={onClick} />);
    click(q("button"));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(q("button").dataset.state).toBe("active");
    expect(q("button").getAttribute("aria-label")).toBe("Copied");
    expect(q('[role="status"]').textContent).toBe("Copied");
    act(() => { vi.advanceTimersByTime(1599); });
    expect(q("button").dataset.state).toBe("active");
    act(() => { vi.advanceTimersByTime(1); });
    expect(q("button").dataset.state).toBe("idle");
    expect(q('[role="status"]').textContent).toBe("");
  });

  it("honours a custom resetAfter and keeps the active icon with 0", () => {
    vi.useFakeTimers();
    mount(<><IconSwapButton icon="copy" activeIcon="check" label="A" resetAfter={300} /><IconSwapButton icon="copy" activeIcon="check" label="B" resetAfter={0} /></>);
    const [a, b] = qa("button");
    click(a!); click(b!);
    act(() => { vi.advanceTimersByTime(300); });
    expect(a!.dataset.state).toBe("idle");
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(b!.dataset.state).toBe("active");
  });

  it("stays idle when the handler returns false, and when disabled", async () => {
    mount(<><IconSwapButton icon="copy" activeIcon="check" label="A" onClick={() => false} /><IconSwapButton icon="copy" activeIcon="check" label="B" onClick={async () => false} /><IconSwapButton icon="copy" activeIcon="check" label="C" disabled /></>);
    const [a, b, c] = qa("button");
    await act(async () => { a!.click(); b!.click(); c!.click(); await Promise.resolve(); });
    expect(qa("button").map((x) => x.dataset.state)).toEqual(["idle", "idle", "idle"]);
  });

  it("follows a controlled `active` prop and renders a text button when given children", () => {
    mount(<IconSwapButton icon="doc" activeIcon="check" label="Save" active>Save</IconSwapButton>);
    const b = q("button");
    expect(b.classList.contains("btn")).toBe(true);
    expect(b.dataset.state).toBe("active");
    expect(b.querySelector(".mk-swap-text")!.textContent).toBe("Save");
  });

  it("animates scale(0.25 → 1) and blur(4px → 0) over 160 ms with a no-bounce curve, and drops the morph under reduced motion", () => {
    expect(css).toContain("--mk-swap-dur: 160ms");
    expect(css).toContain("--mk-swap-ease: cubic-bezier(.2, 0, 0, 1)");
    expect(css).toMatch(/\.mk-swap-icon\[data-on="0"\]\s*\{[^}]*scale\(\.25\)[^}]*blur\(4px\)/);
    expect(css).toMatch(/\.mk-swap-icon\[data-on="1"\]\s*\{[^}]*scale\(1\)[^}]*blur\(0\)/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.mk-swap-icon \{ transform: none !important; filter: none !important/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*:root:not\(\[data-motion="full"\]\) \.mk-swap-icon/);
  });
});

const MODELS = [{ id: "fast", label: "Fast" }, { id: "smart", label: "Smart", sub: "Best for code" }, { id: "deep", label: "Deep" }];
function EffortHost({ onEffort, onModel }: { onEffort?: (e: EffortLevel) => void; onModel?: (m: string) => void }) {
  const [model, setModel] = useState("smart");
  const [effort, setEffort] = useState<EffortLevel>("medium");
  return <ModelEffortSelector label="Agent model" models={MODELS} model={model} effort={effort} radius={8} padding={4}
    onModelChange={(m) => { setModel(m); onModel?.(m); }} onEffortChange={(e) => { setEffort(e); onEffort?.(e); }} />;
}

describe("ModelEffortSelector", () => {
  it("is a labelled group with a model radiogroup and an effort slider", () => {
    mount(<EffortHost />);
    expect(q('[role="group"]').getAttribute("aria-label")).toBe("Agent model");
    const radios = qa('[role="radio"]');
    expect(radios.map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    const s = q('[role="slider"]');
    expect(s.getAttribute("aria-valuemin")).toBe("0");
    expect(s.getAttribute("aria-valuemax")).toBe("3");
    expect(s.getAttribute("aria-valuenow")).toBe("1");
    expect(s.getAttribute("aria-valuetext")).toBe("Medium");
    expect(document.getElementById(s.getAttribute("aria-labelledby")!)!.textContent).toBe("Effort");
  });

  it("keeps radii concentric: the shell is inner + padding", () => {
    mount(<EffortHost />);
    const g = q('[role="group"]');
    expect(g.classList.contains("mk-concentric")).toBe(true);
    expect(g.style.borderRadius).toBe("12px");
    expect(g.style.getPropertyValue("--mk-r-in")).toBe("8px");
    expect(g.style.getPropertyValue("--mk-pad")).toBe("4px");
    expect(q(".mk-effort-model").style.borderRadius).toBe("8px");
  });

  it("steps effort with Left/Right and jumps with Home/End, clamped at the ends", () => {
    const onEffort = vi.fn();
    mount(<EffortHost onEffort={onEffort} />);
    const s = q('[role="slider"]');
    key(s, "ArrowRight"); expect(s.getAttribute("aria-valuetext")).toBe("High");
    key(s, "ArrowRight"); expect(s.getAttribute("aria-valuetext")).toBe("Max");
    key(s, "ArrowRight"); expect(s.getAttribute("aria-valuenow")).toBe("3");
    key(s, "Home"); expect(s.getAttribute("aria-valuetext")).toBe("Low");
    key(s, "ArrowLeft"); expect(s.getAttribute("aria-valuenow")).toBe("0");
    key(s, "End"); expect(s.getAttribute("aria-valuetext")).toBe("Max");
    expect(onEffort.mock.calls.map((c) => c[0])).toEqual(["high", "max", "low", "max"]);
  });

  it("lights detents up to the chosen effort and picks one on click", () => {
    mount(<EffortHost />);
    expect(qa(".mk-detent").map((d) => d.classList.contains("on"))).toEqual([true, true, false, false]);
    click(qa(".mk-detent")[3]!);
    expect(q('[role="slider"]').getAttribute("aria-valuetext")).toBe("Max");
    expect(qa(".mk-detent.cur").map((d) => d.dataset.effort)).toEqual(["max"]);
  });

  it("moves between models with arrow keys, wrapping", () => {
    const onModel = vi.fn();
    mount(<EffortHost onModel={onModel} />);
    const rg = q('[role="radiogroup"]');
    key(rg, "ArrowRight"); key(rg, "ArrowRight"); key(rg, "ArrowLeft");
    expect(onModel.mock.calls.map((c) => c[0])).toEqual(["deep", "fast", "deep"]);
    expect(qa('[role="radio"]')[2]!.getAttribute("aria-checked")).toBe("true");
  });

  it("ignores keys when disabled", () => {
    const onE = vi.fn();
    mount(<ModelEffortSelector models={MODELS} model="fast" effort="low" disabled onModelChange={() => {}} onEffortChange={onE} />);
    key(q('[role="slider"]'), "ArrowRight");
    expect(onE).not.toHaveBeenCalled();
    expect(q('[role="slider"]').getAttribute("aria-disabled")).toBe("true");
  });

  const GROUPED = [
    { id: "a/sonnet", label: "Sonnet", group: "Claude Code · naga" },
    { id: "b/gpt", label: "GPT", group: "Codex" },
    { id: "a/opus", label: "Opus", group: "Claude Code · naga" },
    { id: "unavailable:c", label: "Unavailable", group: "Ollama", disabled: true, reason: "Ollama isn't running." },
  ];

  it("lists chips under their group headings, in first-seen group order", () => {
    mount(<ModelEffortSelector models={GROUPED} model="b/gpt" effort="low" onModelChange={() => {}} onEffortChange={() => {}} />);
    expect(qa(".mk-effort-group-h").map((h) => h.textContent)).toEqual(["Claude Code · naga", "Codex", "Ollama"]);
    expect(qa('[role="radio"] .t').map((t) => t.textContent)).toEqual(["Sonnet", "Opus", "GPT", "Unavailable"]);
    expect(css).toContain(".mk-effort-group");
  });

  it("shows an unavailable provider disabled with its reason, and arrows skip it", () => {
    const onM = vi.fn();
    mount(<ModelEffortSelector models={GROUPED} model="b/gpt" effort="low" onModelChange={onM} onEffortChange={() => {}} />);
    const dead = qa('[role="radio"]')[3]!;
    expect(dead.hasAttribute("disabled")).toBe(true);
    expect(dead.textContent).toContain("Ollama isn't running.");
    click(dead);
    expect(onM).not.toHaveBeenCalled();
    key(q('[role="radiogroup"]'), "ArrowRight");
    expect(onM).toHaveBeenLastCalledWith("a/sonnet"); // wraps past the disabled chip
    key(q('[role="radiogroup"]'), "End");
    expect(onM).toHaveBeenLastCalledWith("b/gpt");
  });

  it("ungrouped options render flat, as before", () => {
    mount(<ModelEffortSelector models={MODELS} model="fast" effort="low" onModelChange={() => {}} onEffortChange={() => {}} />);
    expect(qa(".mk-effort-group")).toHaveLength(0);
  });
});

describe("MetricExplainer", () => {
  const parts = [{ label: "Browser", value: "1.2 GB", share: 0.6 }, { label: "Agent", value: "0.8 GB", share: 0.4 }];

  it("shows a tabular value, status dot and trend with a spoken word", () => {
    mount(<MetricExplainer label="Memory" value="2.0" unit="GB" status="warn" trend="up" breakdown={parts} />);
    expect(q(".mk-metric-value").classList.contains("num")).toBe(true);
    expect(q(".mk-metric-value").textContent).toBe("2.0GB");
    expect(q(".mk-metric-dot").classList.contains("s-warn")).toBe(true);
    expect(q(".mk-metric-trend").textContent).toBe("rising");
    expect(css).toMatch(/\.mk-metric-value\s*\{[^}]*tabular-nums/);
  });

  it("opens a labelled breakdown on click and closes on Escape, returning focus", () => {
    mount(<MetricExplainer label="Memory" value="2.0 GB" breakdown={parts} note="Last 5 minutes" />);
    const b = q<HTMLButtonElement>("button");
    const pop = q(`#${b.getAttribute("aria-controls")}`);
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(pop.hidden).toBe(true);
    expect(pop.getAttribute("role")).toBe("region");
    expect(pop.getAttribute("aria-label")).toBe("Memory breakdown");
    click(b);
    expect(b.getAttribute("aria-expanded")).toBe("true");
    expect(pop.hidden).toBe(false);
    expect(qa("dt").map((d) => d.textContent)).toEqual(["Browser", "Agent"]);
    expect(qa("dd").map((d) => d.textContent)).toEqual(["1.2 GB", "0.8 GB"]);
    expect((qa(".mk-metric-bar > span")[0]!).style.transform).toBe("scaleX(0.6)");
    expect(pop.textContent).toContain("Last 5 minutes");
    key(b, "Escape");
    expect(b.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(b);
  });

  it("closes on a press outside", () => {
    mount(<MetricExplainer label="CPU" value="12%" breakdown={parts} />);
    click(q("button"));
    act(() => { document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })); });
    expect(q("button").getAttribute("aria-expanded")).toBe("false");
  });

  it("is a static pill with no breakdown", () => {
    mount(<MetricExplainer label="Tabs" value={12} />);
    expect(root.querySelector("button")).toBeNull();
    expect(q(".mk-metric-pill.static").textContent).toContain("12");
  });
});

describe("RewindScrubber", () => {
  const now = new Date(2026, 10, 11, 12, 0).getTime();
  const items = [
    { id: "c", label: "Renamed section", ts: now - 60_000, summary: "1 heading changed" },
    { id: "a", label: "First draft", ts: now - 3 * 3600_000 },
    { id: "b", label: "Added list", ts: now - 30 * 60_000 },
  ];

  it("sorts by time, selects the newest and calls it Current", () => {
    mount(<RewindScrubber items={items} onRestore={() => {}} now={now} label="Note history" />);
    const s = q('[role="slider"]');
    expect(s.getAttribute("aria-label")).toBe("Note history");
    expect(s.getAttribute("aria-valuemax")).toBe("2");
    expect(s.getAttribute("aria-valuenow")).toBe("2");
    expect(s.getAttribute("aria-valuetext")).toBe("Renamed section, 1 min ago");
    expect(qa(".mk-rewind-tick").length).toBe(3);
    expect(q(".mk-rewind-time").classList.contains("num")).toBe(true);
    expect(q(".mk-rewind-time time").textContent).toBe(new Date(now - 60_000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    const restore = qa("button").pop()! as HTMLButtonElement;
    expect(restore.textContent).toBe("Current");
    expect(restore.disabled).toBe(true);
  });

  it("steps with Left/Right/Home/End and restores the chosen checkpoint", () => {
    const onRestore = vi.fn(), onChange = vi.fn();
    mount(<RewindScrubber items={items} onRestore={onRestore} onChange={onChange} now={now} />);
    const s = q('[role="slider"]');
    key(s, "ArrowLeft");
    expect(s.getAttribute("aria-valuenow")).toBe("1");
    expect(q(".mk-rewind-label").textContent).toBe("Added list");
    key(s, "Home");
    expect(q(".mk-rewind-label").textContent).toBe("First draft");
    key(s, "ArrowLeft");
    expect(s.getAttribute("aria-valuenow")).toBe("0");
    key(s, "End"); key(s, "ArrowRight");
    expect(s.getAttribute("aria-valuenow")).toBe("2");
    key(s, "Home");
    expect(onChange.mock.calls.map((c) => c[0])).toEqual(["b", "a", "c", "a"]);
    const restore = qa("button").pop()!;
    expect(restore.textContent).toBe("Restore");
    click(restore);
    expect(onRestore).toHaveBeenCalledWith("a");
  });

  it("picks a checkpoint by clicking its tick and places ticks as detents along the rail", () => {
    mount(<RewindScrubber items={items} onRestore={() => {}} now={now} />);
    const ticks = qa(".mk-rewind-tick");
    expect(ticks.map((t) => t.style.left)).toEqual(["0%", "50%", "100%"]);
    click(ticks[0]!);
    expect(q(".mk-rewind-label").textContent).toBe("First draft");
    expect(ticks.map((t) => t.classList.contains("on"))).toEqual([true, false, false]);
  });

  it("says so when there are no checkpoints", () => {
    mount(<RewindScrubber items={[]} onRestore={() => {}} />);
    expect(root.textContent).toContain("No checkpoints yet");
    expect(root.querySelector('[role="slider"]')).toBeNull();
  });
});

describe("SetupChecklistCard", () => {
  const items = (done: boolean[], onAction = vi.fn()) => [
    { id: "a", title: "Connect a model", done: done[0]!, actionLabel: "Connect", onAction },
    { id: "b", title: "Import bookmarks", detail: "From Safari or Chrome", done: done[1]!, onAction },
    { id: "c", title: "Pick a theme", done: done[2]! },
    { id: "d", title: "Invite a teammate", done: done[3]! },
  ];

  it("shows a ring and a tabular `2 of 4 ready` count", () => {
    mount(<SetupChecklistCard items={items([true, false, true, false])} />);
    const ring = q('[role="progressbar"]');
    expect(ring.tagName.toLowerCase()).toBe("svg");
    expect(ring.getAttribute("aria-valuenow")).toBe("2");
    expect(ring.getAttribute("aria-valuemax")).toBe("4");
    expect(ring.getAttribute("aria-label")).toBe("2 of 4 ready");
    expect(q(".mk-setup-count").textContent).toBe("2 of 4 ready");
    expect(q(".mk-setup-count").classList.contains("num")).toBe(true);
    expect(q(".mk-setup-count").getAttribute("aria-live")).toBe("polite");
    expect(q(".mk-setup-title").textContent).toBe("Finish setting up");
    expect(q("section").getAttribute("aria-labelledby")).toBe(q(".mk-setup-title").id);
  });

  it("draws the arc concentric with its track, from 12 o'clock", () => {
    mount(<ProgressRing done={1} total={4} size={40} stroke={4} />);
    const [track, arc] = qa("circle");
    expect(track!.getAttribute("cx")).toBe(arc!.getAttribute("cx"));
    expect(track!.getAttribute("r")).toBe(arc!.getAttribute("r"));
    expect(track!.getAttribute("r")).toBe("18");
    expect(arc!.getAttribute("transform")).toBe("rotate(-90 20 20)");
    const c = 2 * Math.PI * 18;
    expect(Number(arc!.getAttribute("stroke-dashoffset"))).toBeCloseTo(c * 0.75, 5);
  });

  it("offers actions only for steps not done, and marks done steps for assistive tech", () => {
    const onAction = vi.fn();
    mount(<SetupChecklistCard items={items([false, true, false, false], onAction)} />);
    const buttons = qa(".mk-setup-item button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Connect"]);
    click(buttons[0]!);
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(qa(".mk-setup-item .t").map((t) => t.textContent)).toEqual(["Connect a model (to do)", "Import bookmarks (done)", "Pick a theme (to do)", "Invite a teammate (to do)"]);
  });

  it("turns into a completion state when everything is done, and can be dismissed", () => {
    const onDismiss = vi.fn();
    mount(<SetupChecklistCard items={items([true, true, true, true])} onDismiss={onDismiss} />);
    expect(q("section").classList.contains("complete")).toBe(true);
    expect(q(".mk-setup-title").textContent).toBe("All set");
    expect(q("svg").classList.contains("full")).toBe(true);
    expect(root.querySelector(".mk-ring-check")).toBeTruthy();
    click(q('button[aria-label="Close"]'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("names the dismiss control while setup is in progress", () => {
    mount(<SetupChecklistCard items={items([false, false, false, false])} onDismiss={() => {}} />);
    expect(q('button[aria-label="Dismiss setup"]')).toBeTruthy();
  });
});
