// @vitest-environment happy-dom
import { PINCH_IDLE_MS, PINCH_STEP, ZoomRegion } from "@mini/kit";
import { render } from "preact";
import { useRef } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { Controller } from "../src/ui/controller";
import { useChatZoom } from "../src/ui/Zoom";

function need<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Missing ${label}`);
  return value;
}

it("does not count a partial pinch from an earlier visit to the same Agent chat", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  const unexpected = vi.fn((): never => { throw new Error("A passive gesture fixture must not condense or fetch"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(unexpected);
  const listeners = new Set<(settings: unknown) => void>();
  const mini = {
    settings: { labsZoom: true },
    condense: { text: unexpected },
    on(event: string, listener: (settings: unknown) => void) {
      if (event !== "settings") return unexpected();
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
  const c = { mini } as unknown as Controller;
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(new Date(1_000_000));

  function GestureView({ chat }: { chat: string }) {
    const scroll = useRef<HTMLDivElement>(null);
    const zoom = useChatZoom(c, chat);
    return (
      <div class="fixture-scroll" ref={scroll}>
        <ZoomRegion label="Replies" level={zoom.level} onLevel={zoom.setLevel} condenser={zoom.condenser} target={() => scroll.current} gestureOwner={chat}>
          <span>{chat}</span>
        </ZoomRegion>
      </div>
    );
  }
  const part = Math.floor(PINCH_STEP / 2) + 1;
  const scroll = () => need(root.querySelector<HTMLElement>(".fixture-scroll"), "gesture target");
  const current = () => need(root.querySelector<HTMLElement>(".zoom-region"), "Zoom region");
  const draw = (chat: string) => act(() => render(<GestureView chat={chat} />, root));
  const wheel = async (node: HTMLElement) => {
    const event = new WheelEvent("wheel", { deltaY: part, bubbles: true, cancelable: true });
    Object.defineProperty(event, "ctrlKey", { value: true });
    expect(event.deltaY).toBe(part);
    expect(event.ctrlKey).toBe(true);
    await act(() => { node.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
  };

  try {
    await draw("Fictional chat A");
    expect(listeners.size).toBe(1);
    const target = scroll();
    const region = current();
    const start = Date.now();
    await wheel(region);
    expect(region.dataset.zoom).toBe("full");
    await act(() => { vi.advanceTimersByTime(20); });

    await draw("Fictional chat B");
    expect(scroll()).toBe(target);
    expect(current()).toBe(region);
    expect(region.textContent).toContain("Fictional chat B");
    expect(region.dataset.zoom).toBe("full");
    // No pointer event happens in B. Returning to A must still begin a new gesture visit.
    await act(() => { vi.advanceTimersByTime(20); });
    await draw("Fictional chat A");
    expect(scroll()).toBe(target);
    expect(current()).toBe(region);
    expect(region.textContent).toContain("Fictional chat A");
    expect(region.dataset.zoom).toBe("full");
    expect(Date.now() - start).toBeLessThan(PINCH_IDLE_MS);

    await wheel(region);
    const afterFirstInAAgain = region.dataset.zoom;
    await act(() => { vi.advanceTimersByTime(20); });
    await wheel(region);
    expect(region.dataset.zoom).toBe("short");
    expect(unexpected).not.toHaveBeenCalled();

    await act(() => render(null, root));
    expect(listeners.size).toBe(0);
    expect(afterFirstInAAgain).toBe("full");
  } finally {
    await act(() => render(null, root));
    vi.clearAllTimers();
    vi.useRealTimers();
    root.remove();
    fetch.mockRestore();
  }
});
