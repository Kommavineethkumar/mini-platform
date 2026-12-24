// @vitest-environment happy-dom
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SideAnswer } from "../src/core/side-chat";
import { SideChat } from "../src/ui/SideChat";

const must = <T,>(value: T | null | undefined, what = "element"): T => {
  if (value == null) throw new Error(`missing ${what}`);
  return value;
};

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

const type = async (text: string) => {
  const box = (root.querySelector("textarea") as HTMLTextAreaElement);
  await act(() => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
};

const mountTranscriptSideQuestion = async () => {
  const askAside = vi.fn(async (_question: string, _options?: { signal?: AbortSignal }): Promise<SideAnswer> => ({ ok: true, text: "Unused fixture answer" }));
  const closed = vi.fn(), threadPointer = vi.fn();
  function Panel() {
    const [open, setOpen] = useState(true);
    return <div>
      <main data-mini-region="main">
        {open && <SideChat c={{ askAside }} onClose={() => { closed(); setOpen(false); }} />}
        <div data-mini-region="thread" onPointerDown={threadPointer}><span data-test="current-transcript">Earlier reply</span></div>
        <div data-test="outside-transcript">Chat header</div>
      </main>
      <main data-mini-region="main">
        <div data-mini-region="thread"><span data-test="other-transcript">Other reply</span></div>
      </main>
    </div>;
  }
  await act(() => render(<Panel />, root));
  return {
    box: must(root.querySelector("textarea")), askAside, closed, threadPointer,
    pointer(target: string) {
      const event = new Event("pointerdown", { bubbles: true, cancelable: true });
      must(root.querySelector(`[data-test="${target}"]`)).dispatchEvent(event);
      return event;
    },
  };
};

describe("the side chat panel", () => {
  it.each(["live draft", "active composition"] as const)(
    "keeps the unsent Side Question %s while using the owning transcript",
    async (kind) => {
      const { box, askAside, closed, threadPointer, pointer } = await mountTranscriptSideQuestion();
      const words = kind === "live draft" ? "  Which task needs review? " : "";
      let event: Event | undefined;
      await act(() => {
        if (kind === "active composition") box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
        box.value = words;
        box.dispatchEvent(new Event("input", { bubbles: true }));
        event = pointer("current-transcript");
      });
      expect(closed).not.toHaveBeenCalled();
      expect(root.querySelector("textarea")).toBe(box);
      expect(box.value).toBe(words);
      expect(threadPointer).toHaveBeenCalledTimes(1);
      expect(event?.defaultPrevented).toBe(false);
      expect(askAside).not.toHaveBeenCalled();

      await act(() => {
        if (kind === "active composition") box.dispatchEvent(new Event("compositionend", { bubbles: true }));
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(closed).toHaveBeenCalledTimes(1);
      expect(root.querySelector("textarea")).toBeNull();
      expect(askAside).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["current-transcript", "   "],
    ["outside-transcript", "Unsent question"],
    ["other-transcript", "Unsent question"],
  ])("still closes the Side Question for a %s pointer outside draft retention", async (target, words) => {
    const { box, askAside, closed, pointer } = await mountTranscriptSideQuestion();
    await act(() => {
      box.value = words;
      box.dispatchEvent(new Event("input", { bubbles: true }));
      expect(pointer(target).defaultPrevented).toBe(false);
    });
    expect(closed).toHaveBeenCalledTimes(1);
    expect(root.querySelector("textarea")).toBeNull();
    expect(askAside).not.toHaveBeenCalled();
  });

  it("keeps an unsent follow-up while checking the owning transcript during a pending answer", async () => {
    const { box, askAside, closed, threadPointer, pointer } = await mountTranscriptSideQuestion();
    let finish!: (answer: SideAnswer) => void;
    const held = new Promise<SideAnswer>(resolve => { finish = resolve; });
    askAside.mockReturnValueOnce(held);
    try {
      await type("First question");
      const first = askAside.mock.calls[0];
      expect(first?.[0]).toBe("First question");
      const signal = first?.[1]?.signal;
      expect(signal?.aborted).toBe(false);
      const draft = "  My follow-up about that exact reply  ";
      await act(() => {
        box.value = draft;
        box.dispatchEvent(new Event("input", { bubbles: true }));
        expect(pointer("current-transcript").defaultPrevented).toBe(false);
      });
      expect(closed).not.toHaveBeenCalled();
      expect(root.querySelector("textarea")).toBe(box);
      expect(box.value).toBe(draft);
      expect(threadPointer).toHaveBeenCalledTimes(1);
      expect(signal?.aborted).toBe(false);
      await act(async () => { finish({ ok: true, text: "First saved fixture answer" }); await held; });
      expect(root.querySelector(".ag-aside-a")?.textContent).toContain("First saved fixture answer");
      expect(box.value).toBe(draft);
      expect(askAside).toHaveBeenCalledTimes(1);
    } finally {
      finish({ ok: true, text: "Finished fixture" });
    }
  });

  it("shows the question and its answer as it arrives, and clears the box", async () => {
    const asked: string[] = [];
    let finish!: (a: SideAnswer) => void;
    const c = { askAside: (q: string, o?: { onText?: (t: string) => void }) => { asked.push(q); o?.onText?.("In car"); return new Promise<SideAnswer>((r) => { finish = r; }); } };
    await act(() => { render(<SideChat c={c} onClose={() => {}} />, root); });
    expect([...root.querySelectorAll("button")].find((b) => b.textContent === "Ask")?.disabled).toBe(true);
    await type("Which file?");
    expect(asked).toEqual(["Which file?"]);
    expect((root.querySelector("textarea") as HTMLTextAreaElement).value).toBe("");
    expect((root.querySelector(".ag-aside-q") as HTMLElement).textContent).toBe("Which file?");
    expect((root.querySelector(".ag-aside-a") as HTMLElement).textContent).toContain("In car");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(true);
    await act(async () => { finish({ ok: true, text: "In cart.ts" }); });
    expect((root.querySelector(".ag-aside-a") as HTMLElement).textContent).toContain("In cart.ts");
    expect([...root.querySelectorAll("button")].some((b) => b.textContent === "Stop")).toBe(false);
  });

  it("claims one exact side question before repaint and keeps a newly typed follow-up unsent", async () => {
    let finish!: (answer: SideAnswer) => void;
    const pending = new Promise<SideAnswer>(resolve => { finish = resolve; });
    const askAside = vi.fn((_q: string) => pending);
    await act(() => { render(<SideChat c={{ askAside }} onClose={() => {}} />, root); });
    const box = must(root.querySelector("textarea"));
    const submit = () => must(box.form).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    const input = (value: string) => {
      box.value = value;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => input("Earlier question"));
    await act(async () => {
      input("Which task needs review?");
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      submit();
      submit();
    });
    expect(askAside.mock.calls.map(([q]) => q)).toEqual(["Which task needs review?"]);
    await act(async () => {
      input("What should I check next?");
      submit();
      finish({ ok: true, text: "Review the plan." });
      await pending;
    });
    expect(askAside).toHaveBeenCalledTimes(1);
    expect(box.value).toBe("What should I check next?");
    await act(async () => { submit(); });
    expect(askAside.mock.calls.map(([q]) => q)).toEqual(["Which task needs review?", "What should I check next?"]);
    expect([...root.querySelectorAll(".ag-aside-q")].map(q => q.textContent)).toEqual(["Which task needs review?", "What should I check next?"]);
  });

  it("does not send partly composed side question text", async () => {
    const askAside = vi.fn(async (_q: string): Promise<SideAnswer> => ({ ok: true, text: "Fixture answer" }));
    await act(() => { render(<SideChat c={{ askAside }} onClose={() => {}} />, root); });
    const box = must(root.querySelector("textarea"));
    const input = (value: string) => {
      box.value = value;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => input("Earlier question"));
    await act(async () => {
      const ask = must(root.querySelector<HTMLButtonElement>('button[type="submit"]'));
      box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      input("どこ");
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true }));
      ask.click();
    });
    expect(askAside).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    await act(async () => {
      box.value = "どこを確認すればいいですか";
      box.dispatchEvent(new Event("compositionend", { bubbles: true }));
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    expect(askAside.mock.calls.map(([q]) => q)).toEqual(["どこを確認すればいいですか"]);
  });

  it("says why when the model does not answer", async () => {
    const c = { askAside: async (): Promise<SideAnswer> => ({ ok: false, error: "No key" }) };
    await act(() => { render(<SideChat c={c} onClose={() => {}} />, root); });
    await type("q");
    expect((root.querySelector('[role="alert"]') as HTMLElement).textContent).toBe("No key");
  });

  it.each([false, true])("restores only the exact stopped or failed question into an empty draft (%s)", async stopped => {
    let finish!: (answer: SideAnswer) => void;
    const pending = new Promise<SideAnswer>(resolve => { finish = resolve; });
    const askAside = vi.fn((_q: string) => pending);
    await act(() => render(<SideChat c={{ askAside }} onClose={() => {}} />, root));
    const original = "Which draft should I review?\nInclude the deciding detail.";
    await type(original);
    const box = root.querySelector("textarea")!;
    const input = (value: string) => {
      box.value = value;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    await act(() => input("Newer unfinished follow-up"));
    await act(async () => { finish(stopped ? { ok: false, stopped: true } : { ok: false, error: "Fixture unavailable" }); });
    const recover = [...root.querySelectorAll("button")].find(b => b.textContent === "Edit question in draft");
    expect(recover).toBeDefined();
    expect(recover?.disabled).toBe(true);
    expect(box.value).toBe("Newer unfinished follow-up");

    await act(() => input(""));
    expect(recover?.disabled).toBe(false);
    await act(() => { input("Latest follow-up before repaint"); recover?.click(); });
    expect(box.value).toBe("Latest follow-up before repaint");

    await act(() => input(""));
    await act(() => { box.dispatchEvent(new Event("compositionstart", { bubbles: true })); recover?.click(); });
    expect(box.value).toBe("");
    expect(recover?.disabled).toBe(true);
    await act(() => { box.dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await act(() => { recover?.click(); recover?.click(); });
    expect(box.value).toBe(original);
    expect(document.activeElement).toBe(box);
    expect(askAside).toHaveBeenCalledExactlyOnceWith(original, expect.anything());
    expect(root.querySelectorAll(".ag-aside-q")).toHaveLength(1);
  });

  it.each(["composition event", "legacy key code", "composing flag"] as const)(
    "keeps the Side Question draft when Escape belongs to the %s",
    async (signal) => {
      const askAside = vi.fn(async (): Promise<SideAnswer> => ({ ok: true, text: "Fixture answer" }));
      const closed = vi.fn(), bubbled = vi.fn();
      function Panel() {
        const [open, setOpen] = useState(true);
        return <div ref={(el: HTMLDivElement | null) => el?.addEventListener("keydown", bubbled)}>
          {open && <SideChat c={{ askAside }} onClose={() => { closed(); setOpen(false); }} />}
        </div>;
      }
      await act(() => render(<Panel />, root));
      const box = must(root.querySelector("textarea"));
      const pressEscape = (options: KeyboardEventInit = {}, legacy = false) => {
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, ...options });
        if (legacy) Object.defineProperty(event, "keyCode", { value: 229 });
        box.dispatchEvent(event);
        return event;
      };
      const partial = "どこを確認";
      await act(() => {
        box.value = partial;
        box.dispatchEvent(new Event("input", { bubbles: true }));
        if (signal === "composition event") box.dispatchEvent(new Event("compositionstart", { bubbles: true }));
      });
      let imeEscape: KeyboardEvent | undefined;
      await act(() => { imeEscape = pressEscape({ isComposing: signal === "composing flag" }, signal === "legacy key code"); });
      expect(closed).not.toHaveBeenCalled();
      expect(root.querySelector("textarea")).toBe(box);
      expect(document.activeElement).toBe(box);
      expect(box.value).toBe(partial);
      expect(imeEscape?.defaultPrevented).toBe(false);
      expect(bubbled).not.toHaveBeenCalled();
      expect(askAside).not.toHaveBeenCalled();

      await act(() => {
        if (signal === "composition event") box.dispatchEvent(new Event("compositionend", { bubbles: true }));
        pressEscape({ repeat: true });
      });
      expect(closed).not.toHaveBeenCalled();
      await act(() => { pressEscape(); });
      expect(closed).toHaveBeenCalledTimes(1);
      expect(root.querySelector("textarea")).toBeNull();
      expect(askAside).not.toHaveBeenCalled();
    },
  );

  it("keeps the words not asked yet for this chat when it is closed and opened again, until they are asked or cleared", async () => {
    const askAside = vi.fn(async (): Promise<SideAnswer> => ({ ok: true, text: "Fixture answer" }));
    const c = { askAside, state: { conv: { id: "conv_1" } } };
    const open = async () => {
      await act(() => render(null, root));
      await act(() => render(<SideChat key={c.state.conv.id} c={c} onClose={() => {}} />, root));
      return must(root.querySelector("textarea"));
    };
    const write = (box: HTMLTextAreaElement, words: string) => act(() => { box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await write(await open(), "Which vendor is");
    const back = await open();
    expect(back.value).toBe("Which vendor is");
    expect(back.selectionStart).toBe(back.value.length);
    // Another chat has its own.
    c.state = { conv: { id: "conv_2" } };
    expect((await open()).value).toBe("");
    c.state = { conv: { id: "conv_1" } };

    await write(await open(), "");
    expect((await open()).value).toBe("");

    await type("Which vendor is over budget?");
    expect(askAside).toHaveBeenCalledOnce();
    expect((await open()).value).toBe("");
  });

  it("stops a question in flight when it closes, and closes on Escape", async () => {
    let signal: AbortSignal | undefined;
    let closed = 0;
    const c = { askAside: (_q: string, o?: { signal?: AbortSignal }) => { signal = o?.signal; return new Promise<SideAnswer>(() => {}); } };
    await act(() => { render(<SideChat c={c} onClose={() => { closed++; }} />, root); });
    await type("q");
    await act(() => { (root.querySelector('[role="dialog"]') as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(closed).toBe(1);
    await act(() => { render(null, root); });
    expect((signal as AbortSignal | undefined)?.aborted).toBe(true);
  });
});
