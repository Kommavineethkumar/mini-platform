// The settled lines survive a reload (Tide, command.html#tide; LABS-BUILT rounds fifty and fifty-two, "Not built: lines
// that survive a reload"). A request this window was showing as waiting that is answered on the paired phone, its lock
// screen or by an admin of the organization, or that lapses, keeps one quiet line on the island for 15 minutes
// (state/tideSettled.ts), in the shell's own card and in the Island app (state/tideSettledIsland.ts). A reload of the
// window, after an update or when the host came back, dropped them, so "what became of that request?" went unanswered at
// exactly the moment the person looks again.
//
// This window's own session storage keeps which requests, where each was settled and when, never the words. After a reload,
// with Tide on, one read of the host's own list of requests (`GET /api/v1/requests?status=all`, a read) writes each line
// again in the same words, and only when the host's record still agrees: a lapse is still expired, an answer was still
// given on the phone, its lock screen or by the organization. A line whose request is gone from the host, waits again or
// no longer agrees is dropped. Each line keeps its first time, so it goes when it would have gone without the reload.
//
// It only shows. Nothing here answers, hides, snoozes, asks again or undoes anything, and no notice is raised again: the
// person was already told once. Only a reload restores (a new window that copied this one's storage starts empty), and
// nothing comes back once Tide is off.
import type { ApprovalRequest } from "@mini/types";
import { api } from "../api/client";
import { labTide } from "./labSignals";
import { reloadedNavigation } from "./popHandoff";
import { answeredText, answeredVerb, answeredWhere } from "./requestAnswered";
import { lapsedText } from "./requestLapsed";
import { appById, livePending } from "./store";
import { keptSettled, restoreSettledLines, settledShort, type KeptSettled, type SettledLine } from "./tideSettled";

/** The line for `k`, written again from the host's record `r` in the words it had; null when the record no longer agrees
 *  (not settled the same way, or waiting again). */
export function settledLineOf(k: KeptSettled, r: ApprovalRequest, appName: (id: string) => string | undefined): SettledLine | null {
  if (r.id !== k.id) return null;
  if (k.how === "lapsed") {
    if (r.status !== "expired") return null;
    return { id: r.id, how: "lapsed", at: k.at, icon: "clock", text: lapsedText(r, appName), short: settledShort("lapsed", r.kind) };
  }
  if (r.status !== "allowed" && r.status !== "denied") return null;
  if (answeredWhere(r) !== k.how) return null;
  const verb = answeredVerb(r);
  return {
    id: r.id, how: k.how, at: k.at, icon: verb === "did not allow" || verb === "cancelled" ? "x" : "check",
    text: answeredText(r, k.how, appName), short: settledShort(k.how, r.kind),
  };
}

export interface SettledKeepDeps {
  /** The host's requests, every status (a read). */
  list: () => Promise<ApprovalRequest[]>;
  /** This document came from a reload. */
  reloaded: () => boolean;
  now: () => number;
}

const realDeps: SettledKeepDeps = { list: () => api.requests("all"), reloaded: reloadedNavigation, now: () => Date.now() };

/**
 * After a reload with Tide on: put back the lines this window showed before it, read again from the host. Returns the way to
 * stop (a read still on its way is then ignored). Does nothing on a first load, with nothing kept or with Tide off, and
 * reads nothing then.
 */
export function restoreSettled(deps: SettledKeepDeps = realDeps): () => void {
  let live = true;
  if (!labTide.peek() || !deps.reloaded()) return () => { live = false; };
  const kept = keptSettled(deps.now());
  if (!kept.length) return () => { live = false; };
  void deps.list().then((all) => {
    if (!live || !labTide.peek() || !Array.isArray(all)) return;
    const apps = appById.peek();
    const name = (id: string) => apps.get(id)?.manifest.name;
    const waiting = new Set(livePending.peek().map((r) => r.id));
    const lines: SettledLine[] = [];
    for (const k of kept) {
      const r = all.find((x) => x && typeof x === "object" && x.id === k.id);
      if (!r || waiting.has(k.id)) continue;
      const l = settledLineOf(k, r, name);
      if (l) lines.push(l);
    }
    restoreSettledLines(lines);
  }, () => { /* the host could not be read: the lines stay gone, as before */ });
  return () => { live = false; };
}
