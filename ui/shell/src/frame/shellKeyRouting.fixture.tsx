// Browser fixture for shellKeyRouting.browser.mjs: the shell's real run-key bridge, Ctrl+Tab recents and shortcut settings with
// one same-origin app frame running the SDK's own key code. It makes no Host calls; a command that runs shows its toast.
import { effect } from "@preact/signals";
import { emptyLayout } from "../state/layout";
import { focusedId, layout, toasts } from "../state/store";
import { visibleFrames } from "../state/frames";
import { EMPTY_PREFS, assign, workspaceGoCommand } from "../state/shortcutsModel";
import { shortcutOs, shortcutPrefs } from "../state/shortcuts";
import { markReady, registerFrame } from "./bridge";
import { recentsKeyDown, recentsKeyUp } from "./recentTabsKeys";
import { wireRunKeys } from "./runKeys";

const id = "fixture-browser";
const appId = "dev.mini.browser";
layout.value = { ...emptyLayout(), items: [{ id, appId, viewId: "main", slot: "pane" }] };
focusedId.value = id;
visibleFrames.value = new Set([id]);

const pane = document.createElement("iframe");
pane.title = "App frame";
pane.srcdoc = '<!doctype html><input id="field" aria-label="App field"><script type="module">import("/src/frame/shellKeyRouting.frame.ts")</script>';
document.body.append(pane);
// The frame says hello when its SDK code has loaded; the shell then treats it as ready and tells it the run keys.
const reg = registerFrame({ itemId: id, appId, win: pane.contentWindow!, hostOrigin: location.origin, handler: (m) => { if (m.type === "hello") markReady(reg.ctx); } });

wireRunKeys();
// The shell's own document hears Ctrl+Tab and Control coming up, as the shell window does (frame/Frame.tsx).
document.addEventListener("keydown", (e) => { if (recentsKeyDown(e)) e.preventDefault(); });
document.addEventListener("keyup", (e) => { recentsKeyUp(e); });

const seenToasts: string[] = [];
effect(() => { for (const t of toasts.value) if (!seenToasts.includes(t.text)) seenToasts.push(t.text); });

Object.assign(window, {
  routeFixture: {
    ready: (): boolean => !!(pane.contentWindow as unknown as { frameFixture?: unknown } | null)?.frameFixture,
    mac: (): boolean => shortcutOs === "mac",
    told: (): unknown => (pane.contentWindow as unknown as { frameFixture: { told(): unknown } }).frameFixture.told(),
    keysSeen: (): string[] => (pane.contentWindow as unknown as { frameFixture: { keysSeen(): string[] } }).frameFixture.keysSeen(),
    toasts: (): string[] => seenToasts,
    show: (on: boolean): void => { visibleFrames.value = on ? new Set([id]) : new Set(); },
    move: (n: number, chord: string): void => {
      shortcutPrefs.value = { ...EMPTY_PREFS, overrides: assign({}, workspaceGoCommand(n), "key", chord, { os: shortcutOs, hyper: false }) };
    },
    reset: (): void => { shortcutPrefs.value = EMPTY_PREFS; },
  },
});
