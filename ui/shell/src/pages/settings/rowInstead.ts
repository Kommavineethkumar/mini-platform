// A setting that search finds and its page does not show now: it waits for something else (a country, an account, a lab). The jump then
// lands on the row nearest to it, and says in a sentence why. Without this a pick opened the top of a page and said nothing.

export interface Instead { /** The row to light up in its place. Left out: only the page. */ at?: string; why: string }

const NO_ACCOUNT = "You are not signed in to an organisation, so this is not here yet.";
const REMOTE = "This shows once remote access is on and in use.";
const LAB = "This belongs to an experiment that is off. Turn it on under Advanced, in Labs.";
const APP_ONLY = "This works only in the Mini app. This Mini is open in a browser.";
const each = (rows: readonly string[], it: Instead): Record<string, Instead> => Object.fromEntries(rows.map((r) => [r, it]));

export const INSTEAD: Readonly<Record<string, Instead>> = {
  ...each(["region-clock", "region-week"], { at: "region", why: "Choose a country first. Then you can change this." }),
  "gestures-reset": { at: "gestures", why: "Your gestures are how they came, so there is nothing to reset." },
  ...each(["account", "account-status", "account-password", "account-sessions", "account-leave", "org-decides", "org-sharing"], { at: "connect-portal", why: NO_ACCOUNT }),
  "kept-workspaces": { at: "new-workspace", why: "No workspace was removed, so there is nothing to add back." },
  "team-folders": { at: "new-workspace", why: NO_ACCOUNT },
  "show-open-to-team": { why: NO_ACCOUNT },
  ...each(["inbox-apps", "inbox-records"], { at: "notification-apps", why: "This comes with apps that your team made." }),
  "engine-sites": { at: "engines-list", why: "No site has an engine of its own yet. You choose one in the Browser, from the site menu." },
  "lock-touch-id": { at: "lock-now", why: "This computer cannot check that it is you, so Mini asks for your passphrase or recovery key." },
  "backup-kept": { at: "backup", why: "Mini could read everything, so there are no kept copies." },
  "theme-pack-builder": { at: "theme-pack", why: "This needs Builder, which is not installed here. You can add it from the Library." },
  "voice-narration": { at: "voice-narrate", why: LAB },
  ...each(["relay-url", "relay-devices", "relay-protocol", "relay-follow", "relay-link-on", "relay-link-url", "relay-pair-link", "relay-pair-remember", "relay-pair-scope", "relay-tunnel-details"], { at: "relay-status", why: REMOTE }),
  ...each(["seasons", "move-in", "material", "journal-keep", "journal-keep-for", "journal-forget", "tape-forget", "tape-forget-recent", "layout-history-titles", "forget-layout-history", "glance-audience", "glance-away-after"], { why: LAB }),
  ...each(["clipboard-keep", "clipboard-clear", "menubar-key"], { why: APP_ONLY }),
};
