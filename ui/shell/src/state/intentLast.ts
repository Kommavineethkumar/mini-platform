// Which app the person sent each kind of thing to last, so the chooser (frame/IntentChooser.tsx) can list it first.
// Kept in this device's own storage only, never in the settings that sync, and only as ids: the kind of thing (`defaultKey`:
// "share.text", "open.url:web", and "share.text/note" for a thing found in the launcher) and the handler ("dev.mini.notes/view:capture"). Never what was sent, from where or when.
const KEY = "mini.intents.last.v1";
const MOST = 40;
const isId = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200 && !/\s/.test(v);

function read(): Record<string, string> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw).filter(([k, v]) => isId(k) && isId(v))) as Record<string, string>;
  } catch { return {}; }
}

/** The handler used last for `key`, or undefined. */
export const lastHandler = (key: string): string | undefined => { const all = read(); return Object.hasOwn(all, key) ? all[key] : undefined; };

/** Remember that `handlerId` took `key`, the newest `MOST` kinds only. */
export function noteHandler(key: string, handlerId: string): void {
  if (!isId(key) || !isId(handlerId)) return;
  const { [key]: _before, ...rest } = read();
  try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries([...Object.entries(rest), [key, handlerId]].slice(-MOST)))); } catch { /* storage is off: nothing is remembered */ }
}
