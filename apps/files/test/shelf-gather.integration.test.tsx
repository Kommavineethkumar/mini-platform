// @vitest-environment happy-dom
// Two people with a real Portal and a real Mini each, gathered around a shared file: Asha has it open, Ben goes there. The rooms and
// the SDK's `mini.shared` are the real ones. Mini's own window is not here, so `window` below passes on what an app says about its
// item, and a teammate's key, the way the shell does (ui/shell/src/state/sharedItems.ts).
// Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { makeShared } from "../../../sdk/js/src/shared";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.files";
globalThis.ResizeObserver ??= class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

/** One person's window around the app: which item it was told of, and handing it a key. */
function window(real: Mini) {
  let item: { key: string; title: string } | null = null;
  const asked: unknown[] = [];
  const shared = makeShared({ post: (type, payload) => {
    if (type === "shared.ask") asked.push(payload.act);
    if (type === "shared.show") {
      item = payload.item as typeof item;
      if (item) { const { key } = item; queueMicrotask(() => shared.heard({ key, available: true, comments: 0, unread: 0, resolved: false })); }
    }
    return true;
  } });
  const mini = Object.create(real, { shared: { value: shared.api } }) as Mini;
  return { mini, item: () => item, asked, go: (key: string) => shared.open(key) };
}

/** Files's own page, on this person's `mini`. Every page has its own copy of the app. */
async function openFiles(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }, { openRoom }, { shareFile, stopSharing }, { deviceFor }, { checkFile, SHELF_ROOM }] = await Promise.all([
    import("../src/App"), import("preact"), import("../src/shelf/rooms"), import("../src/shelf/jobs"), import("../src/shelf/device"), import("../src/shelf/shelf"), import("../src/shelf/ShelfSheet")]);
  const root = document.createElement("div");
  document.body.append(root);
  // The sheet is drawn beside the page, so a page's own is the one that came with it.
  const before = new Set(document.querySelectorAll(".mini-sheet"));
  render(h(App, {}), root);
  const sheet = () => [...document.querySelectorAll<HTMLElement>(".mini-sheet")].find((s) => !before.has(s));
  const button = (text: string) => [...root.querySelectorAll("button"), ...(sheet()?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text) && !b.disabled);
  const scope = mini.collab.scope(), me = { id: scope.self?.id ?? "", name: scope.self?.name ?? "" };
  return {
    sheet, button,
    press: async (text: string) => { (await until(`the button ${text}`, () => button(text))).click(); },
    row: (name: string) => [...(sheet()?.querySelectorAll<HTMLElement>(".shelf-row") ?? [])].find((r) => r.textContent?.includes(name)),
    title: () => sheet()?.querySelector(".shelf-pane h3")?.textContent,
    /** What "Share file" does, without a folder here to pick from. */
    share: async (name: string, words: string) => {
      const list = await openRoom(SHELF_ROOM, checkFile);
      await until("the list", () => list.status === "live");
      const desk = { open: openRoom, list: list as never, device: deviceFor(mini.context.workspace, scope.key), scopeKey: scope.key, me, signal: new AbortController().signal };
      const file = await shareFile(desk, { path: name, name, bytes: new TextEncoder().encode(words), mtime: 1 }, "");
      return { ...file, stop: async () => { await stopSharing(desk, file); list.close(); } };
    },
    close: () => { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("gathers around a shared file", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const open = async (who: string) => { const at = window(await t.of(who).mini(APP, { labsShelf: true })); return { ...at, ...(await openFiles(at.mini)) }; };
    const asha = await open("Asha");
    await asha.press("Shared files");
    const file = await asha.share("Plan.md", "# Plan\n\nMeet on Tuesday");
    expect(asha.item()).toBeNull();
    (await until("the file on Asha's list", () => asha.row("Plan.md"))).click();
    expect(await until("Asha's window to know", () => asha.item())).toEqual({ key: file.id, title: "Plan.md" });

    // Ben's Files starts for the key alone, as "Go there" does, and shows the same file. His window can name it back.
    const at = window(await t.of("Ben").mini(APP, { labsShelf: true }));
    at.go(asha.item()?.key ?? "");
    const ben = { ...at, ...(await openFiles(at.mini)) };
    await until("Ben at the file", () => ben.title() === "Plan.md" && ben.sheet()?.textContent?.includes("Meet on Tuesday"));
    expect(ben.item()).toEqual(asha.item());
    await until("no mark on what is open", () => ben.row("Plan.md") && !ben.row("Plan.md")?.querySelector(".shelf-mark"));
    await ben.press("Discuss");
    expect(ben.asked).toEqual(["discuss"]);
    expect(ben.sheet()?.querySelector("textarea")).toBeNull();

    // Asha stops sharing: neither window names it any more, and the key leads to one plain line.
    await file.stop();
    await until("nothing named", () => asha.item() === null && ben.item() === null);
    ben.go(file.id);
    await until("the plain line", () => /no longer shared/.test(ben.sheet()?.querySelector(".shelf-pane")?.textContent ?? ""));
    for (const p of [asha, ben]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
