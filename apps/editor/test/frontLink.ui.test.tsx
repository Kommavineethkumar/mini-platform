// @vitest-environment happy-dom
// The file in front, told to the Agent while its Add menu is open (`editor.front`): the place, never the words, and no file that is
// a draft, from elsewhere or may hold keys.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ProvideOptions } from "@mini/sdk/link";
import { parseEditorFront } from "@mini/sdk/editor-front";
import { frontNow, useFrontLink } from "../src/frontLink";

const f = vi.hoisted(() => ({ options: null as unknown, told: [] as unknown[], closed: 0 }));
vi.mock("@mini/sdk", () => ({ mini: { link: { provide: (_: string, o: unknown) => { f.options = o; return { publish: (v: unknown) => f.told.push(structuredClone(v)), signal() {}, close: () => { f.closed++; } }; } } } }));

const TAB = { path: "src/cart.ts", name: "cart.ts", kind: "text", dirty: false };
const AGENT = { appId: "dev.mini.agent", version: "1" };
const root = document.createElement("div");
const subs = new Set<() => void>(), cursor = { current: { line: 11 }, subscribe: (fn: () => void) => { subs.add(fn); return () => { subs.delete(fn); }; } };
const link = () => f.options as ProvideOptions;
function View({ t, sel }: { t: typeof TAB | undefined; sel: { from: number; to: number } | null }) { useFrontLink(t, cursor, sel); return null; }
const draw = (t: typeof TAB | undefined, sel: { from: number; to: number } | null = null) => act(() => { render(<View t={t} sel={sel} />, root); });
const last = () => parseEditorFront(f.told.at(-1));
beforeEach(() => { vi.useFakeTimers(); f.told = []; f.closed = 0; cursor.current = { line: 11 }; });
afterEach(() => { act(() => { render(null, root); }); vi.useRealTimers(); });

it("tells nothing until the Agent asks, refuses any other app, and forgets when the menu closes", () => {
  draw(TAB);
  vi.advanceTimersByTime(500);
  expect(f.told).toEqual([]);
  expect(link().onOpen?.({ appId: "com.other.app", version: "1" })).toBe(false);
  expect(link().onOpen?.(AGENT)).toBe(true);
  expect(f.told).toEqual([{ v: 1, file: { path: "src/cart.ts", name: "cart.ts", line: 11 } }]);
  cursor.current = { line: 12 };
  for (const fn of subs) fn();
  vi.advanceTimersByTime(200);
  expect(last()?.line).toBe(12);
  draw({ ...TAB, dirty: true }, { from: 12, to: 14 });
  vi.advanceTimersByTime(200);
  expect(last()).toEqual({ path: "src/cart.ts", name: "cart.ts", line: 12, selection: { from: 12, to: 14 }, unsaved: true });
  link().onClose?.(AGENT);
  expect(f.told.at(-1)).toEqual({ v: 1, file: null });
  expect(subs.size).toBe(0);
  act(() => { render(null, root); });
  expect(f.closed).toBe(1);
});

it("tells Terminal too, while its menu asks", () => {
  draw(TAB);
  expect(link().onOpen?.({ appId: "dev.mini.terminal", version: "1" })).toBe(true);
  expect(last()?.path).toBe("src/cart.ts");
  link().onClose?.({ appId: "dev.mini.terminal", version: "1" });
  expect(last()).toBeNull();
});

it("never names a draft, a file from elsewhere, one that is not text or one that may hold keys", () => {
  for (const t of [undefined, { ...TAB, draft: true }, { ...TAB, external: true }, { ...TAB, unavailable: true }, { ...TAB, kind: "binary" }, { ...TAB, path: ".env.local" }, { ...TAB, path: "certs/site.pem" }]) expect(frontNow(t, 1, null)).toBeNull();
  for (const path of ["/etc/passwd", "../up.ts", "~/a", "C:\\a", "a\u202eb"]) expect(parseEditorFront({ v: 1, file: { path, line: 1 } })).toBeNull();
  expect(Object.keys(frontNow(TAB, 3, null) ?? {})).toEqual(["path", "name", "line"]);
});
