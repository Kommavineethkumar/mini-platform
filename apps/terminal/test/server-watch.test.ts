// @vitest-environment happy-dom
// What reading the errors of a running server costs beside reading its address: the same rows, at the same moments, once each.
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LastCommand } from "../src/lastCommand";
import { ServerErrors, type ServerSaid } from "../src/serverErrors";
import { ServerWatch } from "../src/serverWatch";
import * as o from "./serverOutput";

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** A server that floods its terminal for ten seconds, with an error in between. */
async function flood(wanted: boolean) {
  const term = new Terminal({ allowProposedApi: true, cols: 100, rows: 30, scrollback: 5000 }), last = new LastCommand(term, () => "/w"), told: (ServerSaid | null)[] = [];
  let rows = 0;
  const buffer = term.buffer, pane = { last, ended: false, term: { get options() { return term.options; }, parser: term.parser, registerMarker: (n?: number) => term.registerMarker(n),
    buffer: { get active() { const b = buffer.active; return { type: b.type, baseY: b.baseY, cursorY: b.cursorY, getLine: (i: number) => { const l = b.getLine(i); return l && { get isWrapped() { return l.isWrapped; }, translateToString: (...a: Parameters<typeof l.translateToString>) => { rows++; return l.translateToString(...a); } }; } }; } } } as unknown as Terminal };
  const write = async (s: string) => { const done = new Promise<void>((r) => { term.write(s, r); }); await vi.advanceTimersByTimeAsync(20); await done; watch.printed(); };
  const watch = new ServerWatch(pane, () => false, () => {}, { reader: () => (wanted ? ServerErrors : null), tell: (s) => { told.push(s); } });
  last.mark({ kind: "promptStart" } as never, null);
  last.told("cmd;node srv.mjs");
  last.mark({ kind: "commandExecuted" } as never, term.registerMarker(0) ?? null);
  watch.started();
  await write("Listening on http://localhost:3000\r\n");
  for (let i = 0; i < 100; i++) { await write(Array.from({ length: 20 }, (_, k) => `GET /page/${i}/${k} 200 3ms\r\n`).join("") + (i % 10 ? "" : `${o.NODE_500.join("\r\n")}\r\n`)); await vi.advanceTimersByTimeAsync(80); }
  await vi.advanceTimersByTimeAsync(3000);
  const { server } = watch;
  watch.close(); term.dispose();
  return { rows, told, server };
}

it("reads no more rows of a flood than it does for the address alone, and finds every error once", async () => {
  const plain = await flood(false), full = await flood(true);
  expect(plain.server?.label).toBe("localhost:3000");
  expect(plain.told).toEqual([]);
  expect(full.server?.label).toBe("localhost:3000");
  expect(plain.rows).toBeGreaterThan(1000);
  expect(full.rows).toBeLessThanOrEqual(plain.rows);
  const said = full.told.filter((s) => s !== null);
  expect(said.at(-1)).toMatchObject({ times: 10, server: true });
  expect(new Set(said.map((s) => s.mark)).size).toBe(1);
  expect(said.length).toBeLessThanOrEqual(10); // it counts up at most once a second
});
