// One small thing Capital keeps for its own page (what was left out, the hours wanted), on this device and for the workspace in front.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";

/** `key` null: nothing is read or kept. `value` is null until it was read. `change` answers whether it was saved; either way it holds until Capital closes. */
export function useStored<T>(key: string | null, workspace: string | undefined, parse: (stored: unknown) => T, pack: (value: T) => unknown): { value: T | null; change: (fn: (value: T) => T) => Promise<boolean> } {
  const [held, setHeld] = useState<{ workspace: string | undefined; key: string; value: T } | null>(null);
  const now = useRef(held), read = useRef(parse);
  read.current = parse;
  const hold = (value: T) => { if (key) { now.current = { workspace, key, value }; setHeld(now.current); } };
  useEffect(() => {
    if (!key) return;
    let live = true;
    const load = () => mini.cap<{ value?: unknown } | undefined>("storage.kv", "getGuarded", { key, expectedWorkspace: workspace })
      .then(r => { if (live) hold(read.current(r?.value)); }, () => { if (live && now.current?.key !== key) hold(read.current(null)); });
    void load();
    const off = mini.on("storage.changed", e => { if (e.key === key && e.workspace === workspace) void load(); });
    return () => { live = false; off(); };
  }, [key, workspace]);
  const mine = held && held.key === key && held.workspace === workspace ? held : null;
  const change = useCallback(async (fn: (value: T) => T) => {
    const was = now.current;
    if (!key || was?.key !== key || was.workspace !== workspace) return false;
    const value = fn(was.value);
    hold(value);
    return mini.cap("storage.kv", "setGuarded", { key, value: pack(value), expectedWorkspace: workspace }).then(() => true, () => false);
  }, [key, workspace]);
  return { value: mine?.value ?? null, change };
}
