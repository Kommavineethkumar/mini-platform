// Automatic backups that keep failing (host: crates/mini-host/src/autobackup.rs). The host says so after the second failure in
// a row and then not again until a backup has worked, so this is one quiet notice and never a series. The settings row says
// what happened and what to do; the notice only leads there.
import { eventTaps, openCore, toast } from "./store";

let wired = false;
export function wireBackupNotice(): void {
  if (wired) return;
  wired = true;
  eventTaps.add((ev) => {
    if (ev.type !== "backup.auto.failed") return;
    toast("Automatic backups are not working.", { icon: "warn", action: "See why", onAction: () => void openCore("settings", "privacy", { row: "backup-auto" }), ttl: 12_000 });
  });
}
