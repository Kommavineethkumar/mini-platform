// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { MiniEvent } from "@mini/types";
import { MiniApiError } from "@mini/sdk";
import type { HelperHost } from "@mini/sdk/helper";
import { Panel } from "../src/panel";

const hosts: HTMLElement[] = [];
afterEach(() => { for (const h of hosts.splice(0)) { render(null, h); h.remove(); } });
const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

function mount(starts: Array<() => unknown>) {
  let n = 0;
  const host: HelperHost = {
    async cap(_c: string, op: string) { if (op === "start") return starts[Math.min(n++, starts.length - 1)]?.() as never; return {} as never; },
    on: (_e: string, _cb: (e: MiniEvent) => void) => () => {},
    hostFetch: async () => new Response(JSON.stringify({ greeting: "Hello from a helper program", pid: 7, at: "2026-01-01T10:00:00Z" })),
    wsUrl: () => "",
  };
  const el = document.createElement("div");
  document.body.append(el);
  hosts.push(el);
  return { el, run: () => act(async () => { render(<Panel host={host} />, el); }) };
}
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text);
const ok = () => ({ service: { id: "hello", port: 9, proxy: "/api/v1/service/dev.acme.hello-panel/hello", logTail: "" } });
const crash = () => { throw new MiniApiError("upstream_error", "x", 502, { reason: "exited", logTail: "Error: listen EADDRINUSE" }); };

describe("Hello Panel", () => {
  it("shows a starting state, then the helper's answer", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const m = mount([() => gate.then(ok)]);
    await m.run();
    expect(m.el.querySelector('[aria-busy="true"]')?.textContent).toContain("Starting the helper");
    release();
    await settle();
    expect(m.el.textContent).toContain("Hello from a helper program (process 7)");
  });

  it("shows why it failed with what the program printed, and Restart brings it up", async () => {
    const m = mount([crash, ok]);
    await m.run();
    await settle();
    expect(m.el.querySelector('[role="alert"]')?.textContent).toContain("node stopped as soon as it started.");
    expect(m.el.querySelector('section[aria-label="What the helper printed"] pre')?.textContent).toBe("Error: listen EADDRINUSE");
    const restart = button(m.el, "Restart");
    expect(restart).toBeTruthy();
    await act(async () => { restart?.click(); });
    await settle();
    expect(m.el.querySelector('[role="alert"]')).toBeNull();
    expect(m.el.textContent).toContain("Hello from a helper program");
  });
});
