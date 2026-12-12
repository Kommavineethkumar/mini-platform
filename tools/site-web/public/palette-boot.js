// Applies the palette chosen with "Surprise me" before the first paint, so a reload does not flash the default
// colors. A classic, blocking script on purpose: modules are deferred and the CSP forbids inline scripts.
// It only checks the shape of the stored entry; surprise.js checks the contrast and clears an unreadable one.
(() => {
  try {
    const stored = JSON.parse(sessionStorage.getItem("mini-site-palette") || "null");
    if (!stored || typeof stored !== "object") return;
    for (const [name, value] of Object.entries(stored)) {
      if (/^--[a-z-]+$/.test(name) && /^#[0-9a-f]{6}$/.test(value)) document.documentElement.style.setProperty(name, value);
    }
  } catch { /* storage blocked or entry broken: keep the default colors */ }
})();
