// @vitest-environment happy-dom
// "Went to …": nothing for what never went anywhere, one line with its way there, several behind one button, and the questions of one
// pane in turn, since Mini answers it only so often.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { WentTo, useWentTo, wentPlaceWords, type WentPlace } from "./parts/wentTo";

const host = document.createElement("div"); document.body.append(host);
const place = (app: string, kind?: string): WentPlace => ({ app, at: Date.now(), open: vi.fn(), ...(kind ? { kind } : {}) });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => { await act(async () => { render(null, host); }); await wait(2000); vi.useRealTimers(); });

it("says one place and opens it, and lists several", async () => {
  await act(async () => { render(<WentTo went={[]} />, host); });
  expect(host.innerHTML).toBe("");
  const one = place("Schedule", "event"), two = place("Canvas");
  await act(async () => { render(<WentTo went={[one]} />, host); });
  expect(host.textContent).toBe("Went to Schedule, as an eventOpen");
  const open = host.querySelector("button");
  expect(open?.getAttribute("aria-label")).toBe("Open: Went to Schedule, as an event");
  open?.click(); expect(one.open).toHaveBeenCalledOnce();
  await act(async () => { render(<WentTo went={[two, one]} />, host); });
  expect(host.textContent).toContain("Went to 2 places");
  await act(async () => { host.querySelector("button")?.click(); });
  const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  expect(rows).toHaveLength(2);
  await act(async () => { rows[0]?.click(); });
  expect(two.open).toHaveBeenCalledOnce();
  expect(wentPlaceWords({ app: "Board", kind: "task" })).toBe("Board, as a task");
});

it("asks for one item after another, again when told, and never shows one item's places under another", async () => {
  const asked: string[] = [], answers: Record<string, WentPlace[]> = { a: [place("Board", "task")], b: [] };
  let look = () => {};
  const Item = ({ id }: { id: string }) => { const w = useWentTo(id, async () => { asked.push(id); return answers[id] ?? []; }); look = w.look; return <div id={id}><WentTo went={w.went} /></div>; };
  await act(async () => { render(<><Item key="a" id="a" /><Item key="b" id="b" /></>, host); });
  await wait(0); expect(asked).toEqual(["a"]);
  await wait(230); expect(asked).toEqual(["a", "b"]);
  expect(host.textContent).toBe("Went to Board, as a taskOpen");
  answers.b = [place("Canvas")];
  look(); await wait(500);
  expect(host.querySelector("#b")?.textContent).toBe("Went to CanvasOpen");
  await act(async () => { render(<Item key="a" id="c" />, host); });
  expect(host.textContent).toBe("");
});
