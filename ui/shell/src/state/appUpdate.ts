// Mini's own updates (host: crates/mini-host/src/app_update.rs): the host looks at the project's release page on a schedule and
// tells us when a newer Mini exists. This only shows that and links to the release page; nothing is downloaded or installed here.
import { signal } from "@preact/signals";
import { api, explain, type AppUpdateStatus } from "../api/client";
import { eventTaps, openCore, toast } from "./store";

export const appUpdate = signal<AppUpdateStatus | null>(null);

/** Core setting (default on): the scheduled check. "Check now" ignores it. */
export const APP_UPDATE_SETTING = "updates.app.check";

/** The one line under "Updates" in Settings > About. Pure, so the wording is tested. */
export function appUpdateLine(s: AppUpdateStatus | null, now = Date.now()): string {
  if (!s) return "";
  if (s.available) return `Mini ${s.available.version} is available. You have ${s.current}.`;
  if (!s.configured) return `You have Mini ${s.current}. This build has no release page to check.`;
  if (s.error && !s.checkedAt) return s.error;
  const ago = s.checkedAt ? sinceText(now - s.checkedAt) : "";
  return `Mini ${s.current} is the latest version${ago ? `, as of ${ago}` : ""}.${s.error ? " The last try did not reach the release page." : ""}`;
}

export function sinceText(ms: number): string {
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export async function refreshAppUpdate(): Promise<void> {
  try { appUpdate.value = await api.appUpdate(); } catch { /* offline or an older host: keep what we had */ }
}

/** The person's own request (menu, Settings): works even with the scheduled check off, and says what it found. */
export async function checkAppUpdate(): Promise<AppUpdateStatus | undefined> {
  try {
    const s = await api.appUpdateCheck();
    appUpdate.value = s;
    return s;
  } catch (e) {
    toast(explain(e));
    return undefined;
  }
}

/** The menu's "Check for Updates…": open About, look, and say the answer. */
export async function checkFromMenu(): Promise<void> {
  void openCore("settings", "", { section: "about" });
  const s = await checkAppUpdate();
  if (!s) return;
  toast(s.available ? `Mini ${s.available.version} is available` : s.error && !s.checkedAt ? s.error : s.configured ? "Mini is up to date" : "This build has no release page to check");
}

let wired = false;
export function wireAppUpdate() {
  if (wired) return;
  wired = true;
  void refreshAppUpdate();
  eventTaps.add((ev) => {
    if (ev.type !== "app.update.available") return;
    void refreshAppUpdate();
    const v = ev.version;
    toast(typeof v === "string" ? `Mini ${v} is available` : "A new version of Mini is available", { action: "See details", onAction: () => void openCore("settings", "", { section: "about" }), ttl: 12_000 });
  });
}
