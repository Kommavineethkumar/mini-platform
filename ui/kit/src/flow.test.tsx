// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodeInput, ConnectionPill, OFFLINE_QUEUE_NOTE, StatePanel, Stepper, fitStepper, latencyText, normalizeCode, stepState } from "./index";

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => render(null, root));
const q = <T extends Element>(s: string) => root.querySelector(s) as T;
const cells = () => [...root.querySelectorAll<HTMLInputElement>(".code-cell")];

describe("ConnectionPill", () => {
  it("writes the state as a word with a polite live region", () => {
    render(<ConnectionPill state="reconnecting" />, root);
    expect(q(".conn-pill").getAttribute("aria-live")).toBe("polite");
    expect(q(".conn-word").textContent).toBe("Reconnecting");
    expect(q(".conn-glyph")).toBeTruthy();
  });
  it("shows latency only when live", () => {
    expect(latencyText("live", 41.6)).toBe("42 ms");
    expect(latencyText("offline", 41)).toBeNull();
    expect(latencyText("live", NaN)).toBeNull();
  });
});

describe("CodeInput", () => {
  it("normalizes spaces and dashes", () => {
    expect(normalizeCode("12 34-56", "digits")).toBe("123456");
    expect(normalizeCode("ab-12", "alphanumeric")).toBe("AB12");
  });
  it("fills every cell on paste and completes", () => {
    const done = vi.fn();
    render(<CodeInput label="Pairing code" length={6} onComplete={done} />, root);
    const ev = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "123 456" } });
    act(() => { cells()[0].dispatchEvent(ev); });
    expect(cells().map((c) => c.value).join("")).toBe("123456");
    expect(done).toHaveBeenCalledWith("123456");
    expect(q("fieldset legend").textContent).toBe("Pairing code");
  });
  it("moves with arrows and backspace", () => {
    render(<CodeInput label="Code" length={4} value="12" />, root);
    cells()[0].focus();
    act(() => { cells()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(cells()[1]);
    cells()[2].focus();
    act(() => { cells()[2].dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })); });
    expect(cells()[1].value).toBe("");
    expect(document.activeElement).toBe(cells()[1]);
  });
  it("keeps only the alphabet when typing and pasting letters into digits", () => {
    const done = vi.fn();
    render(<CodeInput label="Code" length={4} onComplete={done} />, root);
    const ev = Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: () => "a1-b2 c3d4" } });
    act(() => { cells()[0].dispatchEvent(ev); });
    expect(cells().map((c) => c.value).join("")).toBe("1234");
    expect(done).toHaveBeenCalledWith("1234");
  });
  it("jumps with Home and End", () => {
    render(<CodeInput label="Code" length={4} />, root);
    cells()[1].focus();
    act(() => { cells()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(cells()[3]);
    act(() => { cells()[3].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true })); });
    expect(document.activeElement).toBe(cells()[0]);
  });
  it("marks an error in text and attributes", () => {
    render(<CodeInput label="Code" error="That code did not match" />, root);
    expect(q(".code-err").textContent).toContain("did not match");
    expect(cells()[0].getAttribute("aria-invalid")).toBe("true");
  });
});

describe("StatePanel", () => {
  it("renders an error with a retry action", () => {
    const retry = vi.fn();
    render(<StatePanel kind="error" title="Could not load" message="Check your network." action={{ label: "Retry", onClick: retry }} />, root);
    expect(q(".flow-state").getAttribute("role")).toBe("alert");
    act(() => { q<HTMLButtonElement>("button").click(); });
    expect(retry).toHaveBeenCalled();
  });
  it("announces empty and offline politely and focuses the action when asked", () => {
    act(() => { render(<StatePanel kind="offline" title="You are offline" action={{ label: "Retry", onClick: () => {} }} focusAction />, root); });
    expect(q(".flow-state").getAttribute("role")).toBe("status");
    expect(document.activeElement).toBe(q("button"));
    render(<StatePanel kind="empty" title="No items yet" message="Add your first one." />, root);
    expect(q(".flow-state").getAttribute("role")).toBeNull();
  });
  it("shows no action while loading", () => {
    render(<StatePanel kind="loading" title="Loading" action={{ label: "Retry", onClick: () => {} }} />, root);
    expect(root.querySelector("button")).toBeNull();
    expect(q(".flow-state").getAttribute("aria-busy")).toBe("true");
  });
});

describe("Stepper", () => {
  it("classifies steps", () => {
    expect([0, 1, 2].map((i) => stepState(i, 1))).toEqual(["done", "current", "upcoming"]);
  });
  it("reads progress to a screen reader", () => {
    render(<Stepper steps={["Name", "Connect", "Done"]} current={1} />, root);
    expect(root.querySelector("ol")?.getAttribute("aria-label") ?? root.textContent).toBeTruthy();
    expect(root.textContent).toContain("Connect");
  });
  it("marks the current step", () => {
    render(<Stepper steps={["Name", "Connect", "Done"]} current={1} />, root);
    const li = root.querySelectorAll("li");
    expect(li[1].getAttribute("aria-current")).toBe("step");
    expect(li[0].getAttribute("data-state")).toBe("done");
    expect(li[2].getAttribute("data-state")).toBe("upcoming");
  });
  it("fits the layout to the room: full names, the current name, small dots, and wrapping only as a last resort", () => {
    expect(fitStepper(() => false)).toBe("full");
    expect(fitStepper((fit) => fit === "measure")).toBe("compact");
    expect(fitStepper((fit) => fit === "measure" || fit === "compact")).toBe("dots");
    expect(fitStepper(() => true)).toBe("wrap");
  });
  it("measures the list and settles on the layout that fits", () => {
    const widths: Record<string, number> = { measure: 400, compact: 250, dots: 200, wrap: 250 };
    const spy = vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) { return widths[this.dataset.fit ?? ""] ?? 0; });
    const cw = vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    const steps = ["Workspace", "Team", "Join portal", "Your organisation", "Browser", "Apps", "Model"];
    act(() => render(<Stepper steps={steps} current={2} />, root));
    expect(q("ol").getAttribute("data-fit")).toBe("compact");
    // Every name is still in the markup, and the current one is the visible one.
    const li = [...root.querySelectorAll("li")];
    act(() => { for (const l of li) l.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true })); });
    expect(li.map((l) => l.getAttribute("title"))).toEqual(steps);
    // Too wide even with only the current name: the others shrink to dots, still on one line.
    widths.compact = 340;
    act(() => render(<Stepper steps={steps} current={3} />, root));
    expect(q("ol").getAttribute("data-fit")).toBe("dots");
    // Too wide even as dots: only then does it wrap.
    widths.dots = 340;
    act(() => render(<Stepper steps={steps} current={4} />, root));
    expect(q("ol").getAttribute("data-fit")).toBe("wrap");
    widths.measure = 200;
    act(() => render(<Stepper steps={steps.slice(0, 5)} current={1} />, root));
    expect(q("ol").getAttribute("data-fit")).toBe("full");
    spy.mockRestore();
    cw.mockRestore();
  });
});

describe("CodeInput valid and help", () => {
  it("shows a written confirmation and marks the cells when valid is a message, and nothing when it is not set", () => {
    act(() => render(<CodeInput label="Code" length={4} onChange={() => {}} valid="Code looks right" />, root));
    expect(q(".code-ok").textContent).toContain("Code looks right");
    expect(q(".code-input").getAttribute("data-valid")).toBe("");
    act(() => render(<CodeInput label="Code" length={4} onChange={() => {}} />, root));
    expect(root.querySelector(".code-ok")).toBeNull();
    expect(q(".code-input").hasAttribute("data-valid")).toBe(false);
  });
  it("does not say valid while an error is shown", () => {
    act(() => render(<CodeInput label="Code" length={4} onChange={() => {}} valid="Code looks right" error="That code did not match" />, root));
    expect(root.querySelector(".code-ok")).toBeNull();
    expect(cells()[0]?.getAttribute("aria-invalid")).toBe("true");
  });
  it("renders a help slot under the cells", () => {
    act(() => render(<CodeInput label="Code" length={4} onChange={() => {}} help={<button type="button">Get a new code</button>} />, root));
    expect(q(".code-help button").textContent).toBe("Get a new code");
  });
});

describe("ConnectionPill note", () => {
  it("offers the offline-queue sentence and shows a note only when the link is not live", () => {
    expect(OFFLINE_QUEUE_NOTE).toBe("Saved on this device, will sync when you reconnect");
    act(() => render(<ConnectionPill state="offline" note={OFFLINE_QUEUE_NOTE} />, root));
    expect(q(".conn-note").textContent).toContain(OFFLINE_QUEUE_NOTE);
    act(() => render(<ConnectionPill state="live" note={OFFLINE_QUEUE_NOTE} />, root));
    expect(root.querySelector(".conn-note")).toBeNull();
  });
});

describe("Stepper vertical", () => {
  const steps = ["Workspace", "Team", "Your organisation", "Browser"];
  it("lists every name in full, keeps aria-current, and never sets a fit", () => {
    act(() => render(<Stepper steps={steps} current={1} orientation="vertical" />, root));
    const ol = q<HTMLOListElement>("ol");
    expect(ol.getAttribute("data-orientation")).toBe("vertical");
    expect(ol.hasAttribute("data-fit")).toBe(false);
    const li = [...root.querySelectorAll("li")];
    expect(li.map((l) => l.getAttribute("data-state"))).toEqual(["done", "current", "upcoming", "upcoming"]);
    expect(li.filter((l) => l.getAttribute("aria-current") === "step")).toHaveLength(1);
    expect(root.textContent).toContain("Your organisation not started");
  });
  it("drops the fit left from a row when it turns into a column", () => {
    act(() => render(<Stepper steps={steps} current={1} />, root));
    q<HTMLOListElement>("ol").dataset.fit = "dots";
    act(() => render(<Stepper steps={steps} current={1} orientation="vertical" />, root));
    expect(q<HTMLOListElement>("ol").hasAttribute("data-fit")).toBe(false);
  });
});
