// Mini's own updates (host: crates/mini-host/src/app_update.rs): the host looks at the project's release page on a schedule and
// tells us when a newer Mini exists and, when the person asks, fetches it and checks it against the release key (stage). Nothing is
// installed here: the file is kept ready.
import { signal } from "@preact/signals";
import { api, type AppUpdateStatus } from "../api/client";
import { eventTaps, failToast, openCore, toast } from "./store";

export const appUpdate = signal<AppUpdateStatus | null>(null);

/** Core setting (default on): the scheduled check. "Check now" ignores it. */
export const APP_UPDATE_SETTING = "updates.app.check";

/** The one line under "Updates" in Settings > About. Pure, so the wording is tested. */
export function appUpdateLine(s: AppUpdateStatus | null, now = Date.now()): string {
  if (!s) return "";
  if (s.available) return `Mini ${s.available.version} is available. You have ${s.current}.${stageSentence(s)}`;
  if (!s.configured) return `You have Mini ${s.current}. This build has no release page to check.`;
  if (s.error && !s.checkedAt) return s.error;
  const ago = s.checkedAt ? sinceText(now - s.checkedAt) : "";
  return `Mini ${s.current} is the latest version${ago ? `, as of ${ago}` : ""}.${s.error ? " The last try did not reach the release page." : ""}`;
}

/** What the download has done so far, as a sentence to add after the "is available" line; empty before it starts. */
export function stageSentence(s: AppUpdateStatus): string {
  const st = s.stage;
  if (!st) return "";
  if (st.state === "downloading") return " Downloading it now.";
  if (st.state === "ready") return " It is downloaded and checked against Mini's release key. Installing it is not built yet, so the file is only kept ready.";
  if (st.state === "failed") return ` ${st.error ?? "The download did not finish."}`;
  return "";
}

/** The button that starts the download: offered when a newer Mini is known, this build can check one, and none is on its way or done. */
export function downloadAction(s: AppUpdateStatus | null): { label: string; disabled: boolean } | undefined {
  if (!s?.available || !s.canDownload) return undefined;
  switch (s.stage?.state) {
    case "downloading": return { label: "Downloading…", disabled: true };
    case "ready": return undefined;
    case "failed": return { label: "Try the download again", disabled: false };
    default: return { label: "Download update", disabled: false };
  }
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
    failToast(e, { retry: checkAppUpdate });
    return undefined;
  }
}

/** The person's own request: start fetching the newer Mini. The host answers `downloading`; the end arrives as an event. */
export async function downloadAppUpdate(): Promise<void> {
  try {
    appUpdate.value = await api.appUpdateDownload();
  } catch (e) {
    failToast(e);
    await refreshAppUpdate();
  }
}

/** The toast for a newer Mini. It says where the download is, so a person who sees only the toast knows it exists. */
export function availableToastText(version: unknown): string {
  const what = typeof version === "string" ? `Mini ${version} is available` : "A new version of Mini is available";
  return `${what}. Settings, About holds the download.`;
}

/** The menu's "Check for Updates…": open About, look, and say the answer. */
export async function checkFromMenu(): Promise<void> {
  void openCore("settings", "", { section: "about" });
  const s = await checkAppUpdate();
  if (!s) return;
  // A check that never reached the release page is a failure, so it wears the warning mark rather than the kit's default check.
  if (!s.available && s.error && !s.checkedAt) { toast(s.error, { icon: "warn", action: "Try again", onAction: () => void checkFromMenu() }); return; }
  toast(s.available ? `Mini ${s.available.version} is available` : s.configured ? "Mini is up to date" : "This build has no release page to check");
}

let wired = false;
export function wireAppUpdate() {
  if (wired) return;
  wired = true;
  void refreshAppUpdate();
  eventTaps.add((ev) => {
    if (ev.type === "app.update.stage") {
      void refreshAppUpdate();
      if (ev.state === "ready") toast("Mini's update is downloaded and checked", { action: "See details", onAction: () => void openCore("settings", "", { section: "about" }), ttl: 12_000 });
      else if (ev.state === "failed") toast(typeof ev.error === "string" ? ev.error : "The download of Mini's update did not finish", { icon: "warn", action: "Try again", onAction: () => void downloadAppUpdate(), ttl: 12_000 });
      return;
    }
    if (ev.type !== "app.update.available") return;
    void refreshAppUpdate();
    const v = ev.version;
    toast(availableToastText(v), { action: "See details", onAction: () => void openCore("settings", "", { section: "about" }), ttl: 12_000 });
  });
}
