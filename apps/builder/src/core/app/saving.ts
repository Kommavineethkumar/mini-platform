// How the page of a built app saves, and what the person is told when it cannot (docs/design/builder-saves.md).
//
// Everything the page keeps goes out through one `saveQueue`: the app's localStorage (runtime.ts), its records (records.ts), the
// files of those records (files.ts) and the switches of its jobs (jobs.ts). Nothing leaves the queue before Mini has said it is
// stored, one value that Mini refuses never takes others with it, and what could not be saved is tried again for as long as the
// page is open. `saveNotice` is the one line Mini draws, over the app, while something is not saved: what happened, Try again,
// and a copy of what was typed. The app's code takes no part in either.
//
// Both are serialised into the page with `toString()`: neither may reference anything outside its own body.
// Pure: no DOM at module level, no Preact.

export const SAVE_LIMITS = {
  /** Keys in one call: the host's own limit for `setMany` and `deleteMany`. */
  entries: 500,
  /** Characters of values in one call. */
  size: 4_000_000,
  /** The same for one part of a batch, which is not tried again in smaller ones. */
  part: 1_000_000,
  /** Bytes that may still go out while the page is closed: a browser takes 64 KB for all such calls together. */
  leaving: 60_000,
  /** More changes than this on their way (an import) do not all go out in the moment a page has when it is closed. */
  many: 200,
  /** A first change goes out this soon (ms); while someone types, one call every `everyMs`. */
  soonMs: 40,
  everyMs: 300,
  /** No answer for this long is said, while the call goes on. */
  slowMs: 5_000,
  /** What was saved takes longer than this to read: the page says so. */
  openingMs: 700,
  /** A button pressed before the app's script runs is pressed for it then, unless that was longer ago than this. */
  heldMs: 10_000,
  /** A call is given up after this long, twice as long each time, up to `patienceMax`. */
  patienceMs: 15_000,
  patienceMax: 120_000,
  /** Between two tries: twice as long each time, up to `retryMax`. */
  retryMs: 1_000,
  retryMax: 30_000,
} as const;

/** How a call is made: `keepalive` outlives the page, `ms` gives it up. */
export interface CallHow {
  keepalive?: boolean;
  ms?: number;
}
type Cap = (op: string, args: Record<string, unknown>, how?: CallHow) => Promise<unknown>;
/** What a failed call says beside its message: the HTTP status, or that the page is not inside Mini at all. */
export type SaveError = Error & { status?: number; outside?: boolean };

/**
 * Why something is not saved.
 *   away     Mini did not answer, or not well: tried again by itself
 *   lost     Mini no longer knows this page (it was restarted, or the app was updated elsewhere): only opening it again helps
 *   big      more than Mini keeps in one place
 *   refused  Mini said no, in its own words
 *   outside  the page is not open in Mini
 */
export type SaveWhy = "away" | "lost" | "big" | "refused" | "outside";
export interface SaveState {
  /** Changes that are not stored and have failed at least once, or have waited too long. */
  unsaved: number;
  why: SaveWhy | null;
  message: string;
}
export type SaveQueue = ReturnType<typeof saveQueue>;

export function saveQueue(cap: Cap, limits: typeof SAVE_LIMITS) {
  /** `from`: a record as it was where this change began, when only the fields changed here are to go over what is stored by then. */
  type Entry = { value?: unknown; gone: boolean; from?: object };
  /** Not sent yet, or sent without an answer that settles it. The newest value of a key is the only one that counts. */
  const waiting = new Map<string, Entry>();
  const going = new Map<string, Entry>();
  /** What Mini said no to. It stays here until the same key is stored, also while a newer value of it is on its way. */
  const refused = new Map<string, { entry: Entry; error: SaveError; full?: boolean }>();
  const watchers: Array<() => void> = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let tries = 0;
  let slow = false;
  let failure: SaveError | null = null;
  let last = 0;
  // Closed until what was saved before has been read: an app that saw nothing must not write nothing over it.
  let opened = false;

  const tell = () => {
    for (const fn of watchers) fn();
  };
  const later = (ms: number) => {
    if (!timer) timer = setTimeout(() => void flush(), ms);
  };
  /** Mini's own no. Anything else (no answer, a restart, too many calls at once) may be a yes the next time. */
  const isNo = (e: SaveError) => typeof e.status === "number" && e.status >= 400 && e.status < 500 && ![401, 408, 409, 425, 429].includes(e.status);
  const sizeOf = (key: string, entry: Entry) => key.length + (typeof entry.value === "string" ? entry.value.length : (JSON.stringify(entry.value) ?? "").length);
  const parts = (all: Array<[string, Entry]>, size: number) => {
    const out: Array<Array<[string, Entry]>> = [];
    let room = 0;
    for (const item of all) {
      const n = item[1].gone ? 0 : sizeOf(item[0], item[1]);
      const now = out[out.length - 1];
      if (now && now.length < limits.entries && room + n <= size) {
        now.push(item);
        room += n;
      } else {
        out.push([item]);
        room = n;
      }
    }
    return out;
  };
  const send = (part: Array<[string, Entry]>, how: CallHow) =>
    part[0]?.[1].gone ? cap("deleteMany", { keys: part.map(([k]) => k) }, how) : cap("setMany", { entries: Object.fromEntries(part.map(([k, e]) => [k, e.value])) }, how);
  const split = (from: Map<string, Entry>) => {
    const all = Array.from(from);
    return [all.filter(([, e]) => !e.gone), all.filter(([, e]) => e.gone)] as const;
  };

  const deliver = async (part: Array<[string, Entry]>): Promise<void> => {
    try {
      await send(part, { ms: Math.min(limits.patienceMs * 2 ** tries, limits.patienceMax) });
      for (const [k] of part) {
        going.delete(k);
        if (!refused.get(k)?.full) refused.delete(k);
      }
    } catch (err) {
      const error = (err instanceof Error ? err : new Error(String(err))) as SaveError;
      if (!isNo(error)) throw error;
      // One value that does not fit makes Mini refuse the whole call: the others go again without it.
      if (part.length > 1 && [400, 413, 422].includes(error.status ?? 0)) {
        const half = Math.ceil(part.length / 2);
        await deliver(part.slice(0, half));
        await deliver(part.slice(half));
        return;
      }
      for (const [k, sent] of part) {
        const entry = going.get(k) ?? sent;
        going.delete(k);
        refused.set(k, { entry, error });
      }
    }
  };
  /**
   * Two open copies of an app that change different fields of one record at the same moment both keep theirs. Not when the page is
   * going away (`leave`), where there is no time to look first. What is kept here stays as the page has it: the next try looks again.
   */
  const merged = async (of: Map<string, Entry>, together = false): Promise<Map<string, Entry>> => {
    const out = new Map(of);
    const keys = Array.from(of).filter(([, e]) => e.from).map(([k]) => k);
    for (let i = 0; i < keys.length; i += limits.entries) {
      const part = keys.slice(i, i + limits.entries);
      const res = (await cap("getMany", { keys: part }, { ms: Math.min(limits.patienceMs * 2 ** tries, limits.patienceMax) }).catch((err: SaveError) => {
        if (!isNo(err)) throw err;
        return null;
      })) as { values?: Record<string, unknown> } | null;
      for (const k of part) {
        const entry = of.get(k);
        const now = res?.values?.[k] as Record<string, unknown> | null | undefined;
        const mine = entry?.value as Record<string, unknown> | undefined;
        const from = entry?.from as Record<string, unknown> | undefined;
        // One of many that someone removed a moment ago does not come back.
        if (together && res?.values && now === undefined) out.delete(k);
        if (!now || typeof now !== "object" || !mine || !from || now.updatedAt === from.updatedAt) continue;
        const next: Record<string, unknown> = { ...now };
        for (const f of new Set([...Object.keys(mine), ...Object.keys(from)])) if (JSON.stringify(mine[f]) !== JSON.stringify(from[f])) next[f] = mine[f];
        // Like neither of the two, so that the next change here, made to what this page still shows, is looked at as well.
        next.updatedAt = Math.max(Number(mine.updatedAt) || 0, Number(now.updatedAt) || 0) + 1;
        out.set(k, { value: next, gone: false });
      }
    }
    return out;
  };
  const round = async () => {
    for (const [k, e] of waiting) going.set(k, e);
    waiting.clear();
    const late = setTimeout(() => {
      slow = true;
      tell();
    }, limits.slowMs);
    try {
      const [sets, drops] = split(await merged(going));
      for (const part of [...parts(sets, limits.size), ...parts(drops, limits.size)]) await deliver(part);
      tries = 0;
      failure = null;
    } catch (err) {
      failure = err as SaveError;
      tries += 1;
      // What was changed again meanwhile is newer than what did not arrive.
      const newer = Array.from(waiting);
      waiting.clear();
      for (const [k, e] of going) waiting.set(k, e);
      // What it was changed from did not arrive either.
      for (const [k, e] of newer) waiting.set(k, going.has(k) && e.from ? { ...e, from: going.get(k)?.from } : e);
      going.clear();
    }
    clearTimeout(late);
    slow = false;
    last = Date.now();
  };
  /** One try for everything there is. It never rejects: `state` says what is left. */
  const flush = (): Promise<void> => {
    if (running) return running.then(() => (waiting.size > 0 ? flush() : undefined));
    if (timer) clearTimeout(timer);
    timer = null;
    if (!opened || waiting.size === 0) return Promise.resolve();
    running = round().then(() => {
      running = null;
      if (waiting.size > 0) later(tries > 0 ? Math.min(limits.retryMs * 2 ** (tries - 1), limits.retryMax) : limits.soonMs);
      tell();
    });
    return running;
  };
  const change = (key: string, entry: Entry) => {
    if (refused.get(key)?.full) {
      refused.delete(key);
      tell();
    }
    // Several changes before one is stored: from where the first began.
    const had = waiting.get(key) ?? (going.has(key) ? undefined : refused.get(key)?.entry);
    if (had && entry.from) entry = { ...entry, from: had.from };
    // Taken out first, so that the newest change is the last to go.
    waiting.delete(key);
    waiting.set(key, entry);
    if (opened && tries === 0) later(Math.max(limits.soonMs, last + limits.everyMs - Date.now()));
    if (tries > 0 || !opened || waiting.size + going.size === limits.many + 1) tell();
  };
  /**
   * Changes that belong together (an import, its undo, a copy put back), for a caller that tells the person how it went. They go
   * out now, behind what waited, in parts that Mini keeps whole or not at all. The first part that does not arrive ends it, and
   * none of it is tried again. `kept` hears of each part; `sure` is false for one without an answer, which may be there. A value
   * of null removes. With what it was before, only the fields that changed go over what is stored by then, as in `change`.
   */
  const batch = async (changes: Array<[string, unknown, object?]>, kept: (keys: string[], sure: boolean) => void): Promise<void> => {
    await flush();
    while (running) await running;
    // What waits by now was changed after this began (the app draws, and keeps its widget): it is newer, and goes after.
    if (!opened || tries > 0) throw new Error("Mini could not save the last change yet. Try again in a moment.");
    const entries = new Map(changes.map(([k, value, from]): [string, Entry] => [k, value === null ? { gone: true } : { value, gone: false, ...(from ? { from } : {}) }]));
    const run = async () => {
      const [sets, drops] = split(entries);
      for (const part of [...parts(sets, limits.part), ...parts(drops, limits.part)]) {
        const keys = part.map(([k]) => k);
        // On its way like any other change, so what Mini tells about these keys meanwhile is looked at afterwards.
        for (const [k, e] of part) going.set(k, e);
        try {
          const now = await merged(new Map(part), true);
          if (now.size > 0) await send(Array.from(now), { ms: limits.patienceMs });
          for (const k of keys) refused.delete(k);
        } catch (err) {
          if (!isNo(err as SaveError)) kept(keys, false);
          throw err;
        } finally {
          for (const k of keys) going.delete(k);
        }
        kept(keys, true);
      }
    };
    const done = run();
    running = done.catch(() => undefined).then(() => {
      running = null;
      last = Date.now();
      if (waiting.size > 0) later(limits.soonMs);
      tell();
    });
    const now = running;
    await now;
    await done;
  };
  const find = (key: string): Entry | undefined => waiting.get(key) ?? going.get(key) ?? refused.get(key)?.entry;

  return {
    put: (key: string, value: unknown, from?: object) => change(key, { value, gone: false, ...(from ? { from } : {}) }),
    drop: (key: string) => change(key, { gone: true }),
    /** Too large to send at all: the app was told at once, and what Mini has under the key stays. Kept here to be said and copied. */
    full: (key: string, value: unknown, error: Error) => {
      refused.set(key, { entry: { value, gone: false }, error, full: true });
      tell();
    },
    flush,
    batch,
    /** What was saved before is known now: what waited goes out. */
    open: () => {
      opened = true;
      if (waiting.size > 0) later(limits.soonMs);
      tell();
    },
    /** A change of this page that is not stored yet: newer than whatever Mini has under that key. */
    has: (key: string) => find(key) !== undefined,
    /** The values that are not stored yet, of the keys that start with `prefix`. */
    held: (prefix: string): Array<[string, unknown]> => {
      const out = new Map<string, unknown>();
      for (const [k, e] of [...Array.from(refused, ([k, r]) => [k, r.entry] as const), ...going, ...waiting]) {
        if (!k.startsWith(prefix)) continue;
        out.delete(k);
        if (!e.gone) out.set(k, e.value);
      }
      return Array.from(out);
    },
    /** Tries now, also what Mini refused: the person asked, or Mini is back. */
    again: (all = true): Promise<void> => {
      if (all) for (const [k, r] of refused) if (!r.full && !waiting.has(k)) waiting.set(k, r.entry);
      return flush();
    },
    /** The page is going away: what is left goes out in calls that outlive it, without waiting for anything. */
    leave: () => {
      if (!opened) return;
      let room: number = limits.leaving;
      const [sets, drops] = split(new Map([...going, ...waiting]));
      for (const part of [...parts(drops, limits.leaving), ...parts(sets, limits.leaving)]) {
        const bytes = new TextEncoder().encode(JSON.stringify(part)).length;
        const keepalive = bytes <= room;
        if (keepalive) room -= bytes;
        void send(part, { keepalive }).catch(() => undefined);
      }
    },
    /** So much is on its way that closing the page now would lose some of it. */
    much: () => opened && waiting.size + going.size > limits.many,
    watch: (fn: () => void) => void watchers.push(fn),
    state: (): SaveState => {
      const newest = Array.from(refused.values()).pop();
      const no = newest?.error;
      if (no) return { unsaved: tries > 0 ? new Set([...refused.keys(), ...waiting.keys()]).size : refused.size, why: newest?.full || no.status === 413 || /larger than 1 MB|too large/i.test(no.message) ? "big" : "refused", message: no.message };
      if (!opened) return { unsaved: waiting.size, why: null, message: "" };
      if (tries === 0 && !slow) return { unsaved: 0, why: null, message: "" };
      return { unsaved: waiting.size + going.size, why: failure?.status === 401 ? "lost" : "away", message: failure && (failure.status ?? 0) >= 500 ? failure.message : "" };
    },
    /** How often in a row nothing arrived. */
    tries: () => (slow ? Math.max(tries, 2) : tries),
  };
}

// ---- what the person sees ------------------------------------------------------------------------------------------

export type SaveNotice = ReturnType<typeof saveNotice>;

/**
 * The line Mini draws while something in the app is not saved, at the foot of what is on screen, also over an open dialog. In a
 * shadow root, so the app's own styles do not reach it. One thing at a time, the one that matters most.
 */
export function saveNotice(win: Window, queue: ReturnType<typeof saveQueue>, retry: () => Promise<void>) {
  const doc = win.document;
  type Note = { head: string; more: string; calm?: boolean; copy?: string; again?: boolean; reload?: boolean; got?: () => void };
  /** Said once, until the person has read it: a change that the app did not take, or that others did not get. */
  const said: Array<{ head: string; more: string; copy?: string }> = [];
  let load: { why: SaveWhy; message: string } | null = null;
  let opening = false;
  let hidden = "";
  let busy = false;
  let copied = "";
  let told = false;
  let host: HTMLElement | null = null;
  let drawn = "";

  const sentence = (text: string) => {
    const s = text.replace(/\s+/g, " ").trim().slice(0, 200);
    return s && !/[.!?]$/.test(s) ? `${s}.` : s;
  };
  /** A kept value as lines a person can read and paste somewhere. */
  const lines = (value: unknown, depth = 0): string => {
    let v = value;
    if (typeof v === "string") {
      const s = v;
      if (!/^\s*[[{]/.test(s)) return s;
      try {
        v = JSON.parse(s);
      } catch {
        return s;
      }
    }
    if (v === null || v === undefined || v === "" || depth > 6) return "";
    if (Array.isArray(v)) return v.map((x) => lines(x, depth + 1)).filter(Boolean).join(v.some((x) => x && typeof x === "object") ? "\n\n" : ", ");
    if (typeof v !== "object") return String(v);
    const own = ["id", "createdAt", "updatedAt", "addedById", "addedBy", "mine", "demo", "broughtIn", "_auto"];
    return Object.entries(v)
      .filter(([k]) => !own.includes(k) && !k.startsWith("~"))
      .map(([k, x]) => [k.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase(), lines(x, depth + 1)] as const)
      .filter(([, text]) => text !== "")
      .map(([k, text]) => `${k}: ${text}`)
      .join("\n");
  };
  /** What the person typed and Mini does not have. What the app keeps for itself (its widget, a mark) is not theirs to copy. */
  const typed = () =>
    [...queue.held("tb:"), ...queue.held("ls:")]
      .filter(([k]) => !/^ls:app:(?:widget|seeded|reminders)$/.test(k))
      .map(([, v]) => lines(v))
      .filter(Boolean)
      .join("\n\n");

  const note = (): Note | null => {
    const first = said[0];
    if (first) return { ...first, got: () => void said.shift() };
    const s = queue.state();
    const copy = typed();
    if (load) {
      const says = load.message ? ` Mini says: ${sentence(load.message)}` : "";
      if (load.why === "outside") return { head: "What you add here isn't kept", more: "Open this app in Mini to keep it.", ...(copy ? { copy } : {}) };
      if (load.why === "away") return { head: "What you saved isn't here yet", more: `Mini isn't answering. Nothing is lost: it opens by itself when Mini is back.`, again: true };
      return { head: "What you saved didn't open", more: `Nothing in it was changed, but what you add now isn't saved.${says}`, reload: true, ...(copy ? { copy } : {}) };
    }
    if (opening) return { head: "Opening what you saved…", more: "", calm: true };
    if (!s.why || s.unsaved === 0) return null;
    const one = s.unsaved === 1;
    const head = one ? "Your latest change isn't saved" : "Your latest changes aren't saved";
    const it = one ? "it" : "them";
    const base = { head, again: true, ...(copy ? { copy } : {}) };
    // Sending the same again would come to the same.
    if (s.why === "big") return { ...base, again: false, more: "It is more than Mini can keep in one place. Shorten it or remove something, and it is saved by itself." };
    if (s.why === "refused") return { ...base, more: `Mini says: ${sentence(s.message)} Copy what you need before you close this.` };
    if (s.why === "lost") return { ...base, more: `This app lost its connection to Mini. Copy what you need, then close the app and open it again.` };
    // Most calls that get no answer get one a second later. Only what lasts is worth a word.
    if (queue.tries() < 2) return null;
    return { ...base, more: s.message ? `Mini says: ${sentence(s.message)} Keep this open: it tries again by itself.` : `Mini isn't answering. Keep this open: it saves ${it} by itself when Mini is back.` };
  };

  const css = [
    ":host{all:initial;position:fixed;inset:auto 0 0 0;z-index:2147483000;display:flex;justify-content:center;padding:0 12px 12px;pointer-events:none}",
    "section{pointer-events:auto;box-sizing:border-box;width:min(560px,100%);display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:12px 14px;border:1px solid var(--danger,#dc2626);border-radius:12px;background:var(--card,Canvas);color:var(--text,CanvasText);box-shadow:0 12px 40px rgba(0,0,0,.2);font:400 calc(13px*var(--text-scale,1))/1.45 var(--font-ui,system-ui,-apple-system,\"Segoe UI\",sans-serif)}",
    "section[data-calm]{width:auto;border-color:var(--border,currentColor)}",
    "section[data-small]{width:auto;padding:0;border-radius:999px}",
    "div{flex:1 1 260px;min-width:0;overflow-wrap:anywhere}",
    "strong{display:block;font-weight:600}",
    "span{color:var(--muted,inherit)}",
    "p{display:flex;flex-wrap:wrap;gap:8px;margin:0}",
    "button{min-height:32px;padding:0 12px;border:1px solid var(--border,currentColor);border-radius:8px;background:transparent;color:inherit;font:inherit;font-weight:500;cursor:pointer}",
    "button:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}",
    "button:disabled{opacity:.6;cursor:default}",
    "button[data-primary]{border-color:var(--accent,currentColor);background:var(--accent,transparent);color:var(--on-accent,inherit)}",
    "button[data-hide]{border-color:transparent}",
    "section[data-small] button{border:0;border-radius:999px;color:var(--danger,inherit)}",
    "@media (pointer:coarse){button{min-height:44px}}",
    "@media print{:host{display:none}}",
  ].join("\n");

  const copyOut = async (text: string) => {
    // Where the page is refused the clipboard, the runtime copies a selection instead (runtime.ts, `writeText`).
    try { await win.navigator.clipboard.writeText(text); } catch { return; }
    copied = text;
    draw();
  };

  /** Inside the dialog that is open, if one is: the rest of the page takes no press while it is. */
  const place = () => {
    if (!host || !doc.body) return;
    const open = Array.from(doc.querySelectorAll("dialog[open]")).pop();
    const to = open ?? doc.body;
    if (host.parentNode !== to) to.appendChild(host);
  };
  /** How much of the bottom it takes: an app's own message, with its Undo, stands above it (kit.ts, `.toast`). */
  const above = () => {
    const high = drawn && host?.isConnected ? host.getBoundingClientRect().height : 0;
    if (high) doc.documentElement.style.setProperty("--mini-saves", `${Math.ceil(high) - 12}px`);
    else doc.documentElement.style.removeProperty("--mini-saves");
  };
  const button = (label: string, press: () => void, mark?: string) => {
    const b = doc.createElement("button");
    b.type = "button";
    b.textContent = label;
    if (mark) b.setAttribute(mark, "");
    b.addEventListener("click", press);
    return b;
  };
  function draw() {
    // The shell keeps a view with something unsaved in it, whatever else it would do with it (CONTRACT § 5, `unsaved`).
    const now = queue.state().unsaved > 0 || queue.much();
    if (now !== told) {
      told = now;
      try {
        win.parent.postMessage({ mini: 1, type: "unsaved", on: now }, "*");
      } catch {
        // A detached frame has nowhere to report to.
      }
    }
    const n = note();
    if (!n) {
      // Nothing was ever shown, so there is nothing to put away.
      if (!host) return;
      host.remove();
      drawn = "";
      above();
      hidden = "";
      copied = "";
      return;
    }
    const small = hidden === n.head;
    const sign = JSON.stringify([n.head, n.more, !!n.copy, small, busy, !!n.copy && copied === n.copy]);
    if (!host) {
      host = doc.createElement("div");
      host.setAttribute("data-mini-saves", "");
      host.setAttribute("data-no-print", "");
      host.attachShadow({ mode: "open" });
    }
    place();
    if (sign === drawn) return;
    drawn = sign;
    const root = host.shadowRoot as ShadowRoot;
    const had = root.activeElement?.textContent;
    const style = doc.createElement("style");
    style.textContent = css;
    const box = doc.createElement("section");
    box.setAttribute("role", n.calm ? "status" : "alert");
    if (n.calm) box.setAttribute("data-calm", "");
    if (small) {
      box.setAttribute("data-small", "");
      box.append(button("Not saved", () => { hidden = ""; draw(); }));
    } else {
      const text = doc.createElement("div");
      const head = doc.createElement("strong");
      head.textContent = n.head;
      const more = doc.createElement("span");
      more.textContent = n.more;
      text.append(head, ...(n.more ? [more] : []));
      const row = doc.createElement("p");
      if (n.again) {
        const b = button(busy ? "Trying…" : "Try again", () => {
          if (busy) return;
          busy = true;
          draw();
          // Long enough to be seen, so a press that changes nothing still shows that it was taken.
          void Promise.all([retry(), new Promise((r) => setTimeout(r, 500))]).then(() => { busy = false; draw(); });
        }, "data-primary");
        b.disabled = busy;
        row.append(b);
      }
      if (n.reload) row.append(button("Reload", () => win.location.reload(), "data-primary"));
      const { copy, got } = n;
      if (copy) row.append(button(copied === copy ? "Copied" : "Copy it", () => void copyOut(copy)));
      if (!n.calm) row.append(got ? button("Got it", () => { got(); draw(); }) : button("Hide", () => { hidden = n.head; draw(); }, "data-hide"));
      box.append(text, ...(n.calm ? [] : [row]));
    }
    root.replaceChildren(style, box);
    above();
    // The pressed button is another one now: a person on the keyboard goes on from the same place.
    if (had) {
      const all = Array.from(root.querySelectorAll("button"));
      (all.find((b) => b.textContent === had && !b.disabled) ?? all.find((b) => !b.disabled))?.focus();
    }
  }

  // ---- What is being typed (CONTRACT § 5, `typing`): a new version of the app waits for it, so nobody loses half a form ----
  // A form or a dialog holds what was put in it until it is sent, emptied or put away. Outside of one, words count while the caret is
  // in them: an app saves those as they are left.
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  const HOLDER = "form,dialog,[role=dialog],[role=alertdialog]";
  const began = new Map<Element, string>();
  let typing = false, check: ReturnType<typeof setInterval> | undefined;
  const wordsIn = (el: Element): string => ("value" in el ? String((el as Field).value) : el.textContent ?? "").trim();
  const fieldOf = (event: Event): Element | null => {
    const el = (event.composedPath?.()[0] ?? event.target) as Element | null;
    if (el?.nodeType !== 1 || el.closest("[data-mini-saves]")) return null;
    if ((el as HTMLElement).isContentEditable) return el.closest("[contenteditable]") ?? el;
    if (/^(?:TEXTAREA|SELECT)$/.test(el.tagName)) return el;
    return el.tagName === "INPUT" && !/^(?:button|submit|reset|image|hidden|file|checkbox|radio|range|color|search)$/.test((el as HTMLInputElement).type) ? el : null;
  };
  const held = (el: Element, from: string): boolean => {
    if (!el.isConnected || wordsIn(el) === from || wordsIn(el) === "" || el.getClientRects?.().length === 0) return false;
    return el.closest(HOLDER) !== null || (el.tagName !== "SELECT" && el.contains((el.getRootNode() as Document | ShadowRoot).activeElement));
  };
  const look = () => {
    const now = Array.from(began).some(([el, from]) => held(el, from));
    // The word that it is over waits for the next look: what was typed is on its way to Mini by then, and that is said first.
    if (now !== typing) {
      typing = now;
      try {
        win.parent.postMessage({ mini: 1, type: "typing", on: now }, "*");
      } catch {
        // A detached frame has nowhere to report to.
      }
    }
    for (const el of Array.from(began.keys())) if (!el.isConnected) began.delete(el);
    if (now && !check) check = setInterval(look, 1000);
    if (!now && check) {
      clearInterval(check);
      check = undefined;
    }
  };
  // What stood in it before the first key: `beforeinput` comes with the old words still there.
  const start = (event: Event) => {
    const el = fieldOf(event);
    if (el && !began.has(el)) began.set(el, wordsIn(el));
  };
  for (const kind of ["focusin", "beforeinput"]) doc.addEventListener(kind, start, true);
  for (const kind of ["input", "change"]) doc.addEventListener(kind, () => { if (!typing) look(); }, true);
  // Sent, or put back: what stands in its fields now is where the next change starts from.
  for (const kind of ["submit", "reset"]) doc.addEventListener(kind, (event) => {
    const form = event.target as Element | null;
    setTimeout(() => { for (const el of Array.from(began.keys())) if (form?.contains(el)) began.set(el, wordsIn(el)); }, 0);
  }, true);

  queue.watch(draw);
  // An app that redraws its page takes the line out with it, and a dialog that opens would cover it.
  const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
  if (typeof Observer === "function") new Observer(() => { if (drawn) place(); }).observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
  // Reloading or closing the window would lose what is not saved: the browser asks first.
  win.addEventListener("beforeunload", (event) => {
    if ((queue.state().unsaved > 0 && typed()) || queue.much()) event.preventDefault();
  });

  return {
    /** The app has not started: what was saved is still being read. */
    opening: (on: boolean) => {
      opening = on;
      draw();
    },
    /** What was saved before could not be read yet, or at all; null: it is here. */
    load: (why: SaveWhy | null, message = "") => {
      load = why ? { why, message } : null;
      draw();
    },
    /** One change that is not kept and will not be by itself, with what the person typed. */
    say: (more: string, value?: unknown) => {
      const copy = value === undefined ? "" : lines(value);
      // Said once, but what was typed in another change is not the same.
      if (said.some((s) => s.more === sentence(more) && (s.copy ?? "") === copy)) return;
      said.push({ head: "That wasn't saved", more: sentence(more), ...(copy ? { copy } : {}) });
      if (said.length > 5) said.splice(1, 1);
      draw();
    },
  };
}
