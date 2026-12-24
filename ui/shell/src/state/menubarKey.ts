// The menu bar window's key, from any app: the desktop registers the person's key for `openMenubar` (Settings › Shortcuts) with the
// system, and opens or closes the window itself when it is pressed. Main window only; a browser has no system-wide keys.
import { computed, effect, signal, untracked } from "@preact/signals";
import { formatChord, MENUBAR_COMMAND, nativeAcceleratorOf, bindingOf, type Os } from "./shortcutsModel";
import { shortcutPrefs, shortcutPrefsRead } from "./shortcuts";

const NAME = "menubar";

/** The key and what the system made of it: `on` from any app, `refused` (it still works inside Mini), `asked` with no answer yet, `off` with no key. */
export const menubarKey = signal<{ chord: string | null; state: "off" | "asked" | "on" | "refused"; reason?: string }>({ chord: null, state: "off" });

let onResult: (r: { ok: boolean; reason?: string }) => void = () => {};

/** The desktop's answer to a registration, `{name, ok, reason?}`; false when it is about another key. */
export function receiveShortcutResult(raw: unknown): boolean {
  const r = raw as { name?: unknown; ok?: unknown; reason?: unknown } | null;
  if (!r || typeof r !== "object" || r.name !== NAME) return false;
  onResult({ ok: r.ok === true, ...(typeof r.reason === "string" && r.reason ? { reason: r.reason.slice(0, 200) } : {}) });
  return true;
}

export function wireMenubarKey(toDesktop: (msg: Record<string, unknown>) => void, say: (text: string) => void, os: Os): () => void {
  const chord = computed(() => (shortcutPrefsRead.value ? bindingOf(shortcutPrefs.value.overrides, MENUBAR_COMMAND, "key", { os, hyper: false }) : undefined));
  const stop = effect(() => {
    const c = chord.value;
    if (c === undefined) return;
    const accelerator = c && nativeAcceleratorOf(c, os);
    untracked(() => {
      if (accelerator) toDesktop({ type: "shortcut.register", name: NAME, accelerator });
      else if (menubarKey.value.state !== "off") toDesktop({ type: "shortcut.unregister", name: NAME });
      menubarKey.value = accelerator ? { chord: c, state: "asked" } : { chord: null, state: "off" };
    });
  });
  onResult = ({ ok, reason }) => {
    const { chord: c } = menubarKey.peek();
    if (!c) return;
    menubarKey.value = ok ? { chord: c, state: "on" } : { chord: c, state: "refused", ...(reason ? { reason } : {}) };
    if (ok) return;
    // The desktop keeps the earlier key when a new one is refused: let it go, so no key works that Settings does not show.
    toDesktop({ type: "shortcut.unregister", name: NAME });
    if (shortcutPrefs.peek().overrides[MENUBAR_COMMAND]?.key) say(`${formatChord(c, os)} opens the menu bar window only inside Mini.${reason ? ` ${reason}` : ""}`);
  };
  return () => { stop(); onResult = () => {}; };
}

/** Test hook. */
export function resetMenubarKeyForTest(): void {
  menubarKey.value = { chord: null, state: "off" };
  onResult = () => {};
}
