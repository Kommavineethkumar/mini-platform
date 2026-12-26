// @vitest-environment happy-dom
// `mini.ui.openOutside(url)` sends `open.outside {id, url}` and resolves with the shell's word (CONTRACT § 5).
import { expect, it, vi } from "vitest";
import { createMini } from "../src/index";
import { fakeRoot, makeFetch, makeShell, tick } from "./harness";

async function start() {
  const shell = makeShell({});
  const mini = createMini({ bridge: shell.bridge, fetch: makeFetch(() => ({ json: {} })).fetch, root: fakeRoot(), document });
  await mini.ready();
  return { shell, mini };
}
const sent = async (shell: ReturnType<typeof makeShell>) => {
  for (let i = 0; i < 5 && !shell.fromApp.some((m) => m.type === "open.outside"); i++) await tick();
  return shell.fromApp.filter((m) => m.type === "open.outside");
};

it("carries only the address, and says whether the shell opened it", async () => {
  const { shell, mini } = await start();
  const p = mini.ui.openOutside("https://bank.example/");
  const [msg] = await sent(shell);
  expect(msg).toEqual({ mini: 1, type: "open.outside", id: expect.any(String), url: "https://bank.example/" });
  shell.send({ type: "open.outside.result", re: msg.id, ok: true });
  await expect(p).resolves.toBe(true);
});

it("is false when the shell says no, and when an older one never answers", async () => {
  const { shell, mini } = await start();
  const no = mini.ui.openOutside("https://bank.example/");
  const [msg] = await sent(shell);
  shell.send({ type: "open.outside.result", re: msg.id, ok: false });
  await expect(no).resolves.toBe(false);
  vi.useFakeTimers();
  try {
    const silent = mini.ui.openOutside("https://bank.example/");
    await vi.advanceTimersByTimeAsync(2000);
    await expect(silent).resolves.toBe(false);
  } finally { vi.useRealTimers(); }
});
