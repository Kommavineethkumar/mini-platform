// @vitest-environment happy-dom
// When Mini closes, a paired phone is told so and shows the page for a new code. That page has to be on the phone by then:
// it used to be fetched only at that moment, from the Mini that had just gone, and the phone stayed blank.
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { emptySnapshot, notHere } from "../src/model";
import { REMOTE_BOOTSTRAP_META } from "../src/protocol";

const fetched = vi.hoisted(() => ({ entry: 0 }));
vi.mock("../src/ui/PairEntry", () => { fetched.entry++; return { PairEntry: ({ error }: { error?: string }) => <p class="entry">{error}</p> }; });
import { mount } from "../src/ui/App";

class Stream {
  static last: Stream | undefined;
  readyState = 1;
  onopen = null; onmessage = null; onerror = null;
  on = new Map<string, (e: { data: string }) => void>();
  constructor(public url: string) { Stream.last = this; }
  addEventListener(t: string, f: (e: { data: string }) => void) { this.on.set(t, f); }
  close() { this.readyState = 2; }
}

it("has the page for a new code ready while the phone is still paired, and shows it when Mini closes", async () => {
  const meta = document.head.appendChild(Object.assign(document.createElement("meta"), { name: REMOTE_BOOTSTRAP_META, content: JSON.stringify({ sessionId: "rs_1", apiBase: "/remote/rs_1", via: "direct" }) }));
  const host = document.body.appendChild(document.createElement("div"));
  const env = {
    location: { pathname: "/remote/rs_1", search: "", hash: "#pair=K7QX29MF" }, history: { replaceState: () => {} }, storage: [], userAgent: "", platform: "", document, EventSource: Stream,
    fetch: async (url: string) => new Response(JSON.stringify(url.endsWith("/pair") ? { clientToken: "tok", deviceId: "d", snapshot: emptySnapshot() } : emptySnapshot()), { headers: { "Content-Type": "application/json" } }),
  };
  await act(async () => { await mount(host, { linkEnv: env as never }); });
  await vi.waitFor(() => expect(fetched.entry).toBe(1));
  await vi.waitFor(() => expect(Stream.last?.on.has("revoked")).toBe(true));
  expect(host.querySelector(".entry")).toBeNull();
  await act(async () => { Stream.last?.on.get("revoked")?.({ data: JSON.stringify({ reason: "stopped" }) }); });
  await vi.waitFor(() => expect(host.querySelector(".entry")?.textContent).toMatch(/^Sharing was stopped on your computer/));
  meta.remove();
});

it("says in plain words that an app is missing, never the action's name", () => {
  expect(notHere("agent.ask.v1", false)).toBe("The Agent is not in Mini on your computer, or it is turned off. Look for it in the Library there, then try again.");
  expect(notHere("notes.add.v1", true)).toBe("The app that does this is not in Mini, or it is turned off. Look for it in the Library, then try again.");
});
