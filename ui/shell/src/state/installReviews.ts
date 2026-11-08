// Install reviews that did not start in this window. The host emits `install.review {review}` for every install that needs
// consent, including `mini app install` run in a terminal (CONTRACT § 7), but also for the installs this window starts
// itself. A window's own flows claim their review (`claim`); one nobody claimed within a moment came from elsewhere and is
// offered to the person (a toast, then the same review dialog the Library uses). Pure, so it is unit-tested.
export interface PendingReview {
  /** The host's review as it came (flat `{id, appId, name, version, publisher, capabilities, scope, expiresAt}`). */
  raw: Record<string, unknown>;
  id: string;
  appId: string;
  name: string;
  version: string;
  at: number;
  expiresAt?: number;
}

/** How long a review may be claimed by this window's own flow before it counts as foreign. */
export const CLAIM_GRACE_MS = 1500;
/** Reviews last an hour on the host; keep them no longer than that. */
const MAX_AGE_MS = 60 * 60_000;
const MAX_KEPT = 8;

const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");
const asMs = (t: number) => (t < 1e12 ? t * 1000 : t);

export function parseReviewEvent(ev: Record<string, unknown>, now: number): PendingReview | null {
  const raw = ev.review;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id ?? r.reviewId);
  if (!id) return null;
  const appId = str(r.appId ?? (r.app as Record<string, unknown> | undefined)?.id);
  const name = str(r.name ?? (r.app as Record<string, unknown> | undefined)?.name) || appId || "An app";
  const exp = typeof r.expiresAt === "number" && Number.isFinite(r.expiresAt) ? asMs(r.expiresAt) : undefined;
  return { raw: r, id, appId, name, version: str(r.version ?? (r.app as Record<string, unknown> | undefined)?.version, 40), at: now, expiresAt: exp };
}

export class ReviewTracker {
  private waiting = new Map<string, PendingReview>();
  private offered = new Map<string, PendingReview>();
  private claimed = new Set<string>();

  /** An `install.review` event arrived. */
  add(ev: Record<string, unknown>, now: number): PendingReview | null {
    const p = parseReviewEvent(ev, now);
    if (!p || this.claimed.has(p.id) || this.waiting.has(p.id) || this.offered.has(p.id)) return null;
    this.waiting.set(p.id, p);
    return p;
  }

  /** This window's own install flow got the review back from the host: it is not foreign. */
  claim(id: string): void {
    this.claimed.add(id);
    this.waiting.delete(id);
    this.offered.delete(id);
    if (this.claimed.size > 64) this.claimed = new Set([...this.claimed].slice(-32));
  }

  /** Reviews nobody claimed within the grace period: the ones to offer. Each is returned once. */
  due(now: number): PendingReview[] {
    this.prune(now);
    const out: PendingReview[] = [];
    for (const p of [...this.waiting.values()]) {
      if (now - p.at < CLAIM_GRACE_MS) continue;
      this.waiting.delete(p.id);
      this.offered.set(p.id, p);
      out.push(p);
    }
    while (this.offered.size > MAX_KEPT) this.offered.delete(this.offered.keys().next().value!);
    return out;
  }

  /** The app was installed (by whoever confirmed) or the review was answered: forget what belongs to it. */
  settled(appId: string): string[] {
    const gone: string[] = [];
    for (const m of [this.waiting, this.offered]) for (const [id, p] of m) if (p.appId === appId) { m.delete(id); gone.push(id); }
    return gone;
  }

  forget(id: string): void { this.waiting.delete(id); this.offered.delete(id); }

  list(): PendingReview[] { return [...this.offered.values()]; }

  private prune(now: number): void {
    for (const m of [this.waiting, this.offered]) for (const [id, p] of m) if ((p.expiresAt !== undefined && p.expiresAt <= now) || now - p.at > MAX_AGE_MS) m.delete(id);
  }
}
