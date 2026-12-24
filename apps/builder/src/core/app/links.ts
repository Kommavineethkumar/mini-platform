// Opening a website from a generated html app: `mini.open("https://…")` (docs/design/builder-app-capabilities.md, "Opening a
// website"). The app names an address; Mini's own dialog (the shell's chooser for `open.url`, CONTRACT § 3.8) shows the
// person the site and the whole address, and only their press there opens it. The app never opens a window itself: the
// runtime keeps `window.open` locked.
//
// The rules here (a web address, a real press just before, one website per press) run in the app's own page, so they keep
// an honest app well behaved and are not a security boundary. The dialog is drawn outside the page.
// Pure: no DOM at module level, no Preact. `bootLinks` is serialised with `toString()`, so it references nothing outside its body.

/** `mini.open` as a call or a test, never `somemini.open` or `x.mini.open`. */
export const OPEN_USE = /(?<![\w$.])mini\s*\.\s*open(?![\w$])/;
/** The longest address an app may open. */
export const OPEN_URL_MAX = 2000;
/** How long after a press a website may still be asked for, where the browser does not say so itself (ms). */
export const OPEN_PRESS_MS = 5000;
/** What `mini.open` resolves to in the preview and the smoke run, where nothing opens. */
export const PREVIEW_OPEN_MESSAGE = "Websites open once the app is added to Mini. Nothing opens in this preview.";

/** What Mini's shell answered about one address. `status` is the one of `intent.result` (CONTRACT § 3.8). */
export interface OpenAnswer {
  ok: boolean;
  status: string;
  message?: string;
}

interface LinkConfig {
  max: number;
  pressMs: number;
  preview: string;
}

/** The source the generated page runs after the runtime, only for an app whose script uses `mini.open`. */
export function linkBootSource(): string {
  const config: LinkConfig = { max: OPEN_URL_MAX, pressMs: OPEN_PRESS_MS, preview: PREVIEW_OPEN_MESSAGE };
  return `\n(${bootLinks.toString()})(window,${JSON.stringify(config)});`;
}

type OpenHost = { open?(url: string): Promise<OpenAnswer> } | null;

/**
 * Adds `mini.open(address)` through the runtime's `__mb.plug`. It never rejects: it resolves to "" when there is nothing to
 * say (the website opened, or the person pressed Cancel), and otherwise to one plain sentence the app can show.
 */
function bootLinks(win: Window & { __mb?: unknown }, cfg: LinkConfig) {
  const mb = win.__mb as { plug?: (plug: (host: unknown) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const Url = (win as unknown as { URL?: typeof URL }).URL || URL;
  // Taken now, before the app's script can replace it. Older web views do not have it; the time of the press stands in.
  const activation = (win.navigator as { userActivation?: { isActive: boolean } }).userActivation;
  let pressedAt = 0;
  for (const type of ["pointerdown", "click", "keydown"]) {
    win.addEventListener(type, (e) => { if (e.isTrusted) pressedAt = Date.now(); }, true);
  }
  let asking = false;

  mb.plug((host) => ({
    open: async (address: unknown): Promise<string> => {
      let url: URL;
      try {
        url = new Url(String(address).trim());
      } catch {
        return "That is not a full web address. It must start with https://.";
      }
      if (url.protocol !== "https:" && url.protocol !== "http:") return "Only web addresses that start with https:// can be opened.";
      if (url.username || url.password) return "That address has a sign-in in it, so it was not opened.";
      if (url.href.length > cfg.max) return "That address is too long to open.";
      const to = host as OpenHost;
      if (!to || typeof to.open !== "function") return cfg.preview;
      if (asking) return "Mini is already asking about a website.";
      // One press, one website: the press is used up here, so a script cannot ask again until the person presses again.
      const pressed = pressedAt > 0 && Date.now() - pressedAt <= cfg.pressMs && (!activation || activation.isActive);
      if (!pressed) return "A website opens only when you press a button for it.";
      pressedAt = 0;
      asking = true;
      try {
        const answer = await to.open(url.href);
        if (answer.ok || answer.status === "cancelled") return "";
        if (answer.status === "none") return "No app in Mini opens websites yet. Get one in the Library.";
        return answer.message || "The website could not be opened.";
      } catch (e) {
        return (e instanceof Error && e.message) || "The website could not be opened.";
      } finally {
        asking = false;
      }
    },
  }));
}
