// The phone page runs in an origin of its own (see `page_policy` in relay.rs), where the browser gives it no storage.
// This stands in for `localStorage` and `sessionStorage`: what the page keeps goes into this tab's history entry, so a
// reload or a tab the phone put to sleep comes back paired, and no other page ever sees it.
(() => {
  try { window.localStorage.length; return; } catch { /* none here */ }
  const KEY = "miniRemoteKept";
  const kept = new Map();
  try {
    for (const [k, v] of Object.entries(history.state?.[KEY] ?? {})) if (typeof v === "string") kept.set(k, v);
  } catch { /* starts empty */ }
  const save = () => {
    try {
      const now = history.state;
      history.replaceState({ ...(now && typeof now === "object" ? now : {}), [KEY]: Object.fromEntries(kept) }, "");
    } catch { /* kept until the page closes */ }
  };
  const store = {
    getItem: (k) => kept.get(String(k)) ?? null,
    setItem: (k, v) => { kept.set(String(k), String(v)); save(); },
    removeItem: (k) => { if (kept.delete(String(k))) save(); },
    clear: () => { kept.clear(); save(); },
    key: (i) => [...kept.keys()][i] ?? null,
    get length() { return kept.size; },
  };
  for (const name of ["localStorage", "sessionStorage"]) {
    try { Object.defineProperty(window, name, { value: store, configurable: true }); } catch { /* the page copes without */ }
  }
  // The page may write its own history state, or go back to an entry written earlier: put the current values there too.
  window.addEventListener("popstate", save);
  window.addEventListener("pagehide", save);
})();
