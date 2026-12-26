// `mini.access` (docs/CONTRACT.md § 3.21, developer/asking-for-access.md): how an access of this app stands, asking the person for it
// with a reason, and going on calmly after a no.
//
//   const r = await mini.access.use("host.fs", "To save the report beside your other files", () => mini.fs.writeText(path, text));
//   if (!r.ok) setLine(r.says);        // "Mini didn't get a yes, so nothing was changed." The app goes on.
//
// The person decides on Mini's card, where the reason is shown as this app's own words. A view may ask while it is open; a worker, a
// widget and an agent may not. The app can ask only for what its manifest declares, once at a time, and not again soon after a no.
import type { MiniEvent } from "@mini/types";
import type { CapCaller } from "./caps";
import type { AccessChange } from "./accessChange";

export type AccessState =
  /** It works now, until `until` when that is set. */ | "allowed"
  /** It works for the next call, and no other. */ | "once"
  /** The person has not allowed it, took it back, or its time is over. */ | "off"
  /** The person's organisation does not let apps do this. */ | "organisation"
  /** This app's manifest does not ask for it. */ | "undeclared";

export interface AccessNow {
  capability: string;
  state: AccessState;
  /** `allowed` or `once`: it works for at least one call. */
  ok: boolean;
  /** When it ends by itself (ms). */
  until?: number;
  /** `ask` would show the person a card now. When false and the state is `off`, offer `openPage()`. */
  canAsk: boolean;
  /** After a no: from when the app may ask again (ms). */
  askAgainAt?: number;
  /** What came of `ask`: the person said no, or nobody answered. */
  answer?: "no" | "none";
}
export type AccessUse<T> = { ok: true; value: T } | { ok: false; access: AccessNow; /** One calm line for the person. */ says: string };

export interface MiniAccess {
  /** How it stands now. Asks nobody. */
  check(capability: string): Promise<AccessNow>;
  /**
   * Ask the person, from a press of theirs. `reason` is what you need it for, in their words, at most 160 letters ("To save the report
   * beside your other files"). Answers how it stands after that; a no is an answer, not an error. Without a card when it is allowed
   * already or the app may not ask now.
   */
  ask(capability: string, o: { reason: string }): Promise<AccessNow>;
  /** Do `run`; when it is refused for want of this access, ask once and do it again. Any other error is thrown as it was. */
  use<T>(capability: string, reason: string, run: () => Promise<T>): Promise<AccessUse<T>>;
  /** Told when an access of this app begins, ends by itself or is taken back; not of a yes for one call, which `ask` answers. Returns the stop function. */
  onChange(cb: (change: { capability: string; allowed: boolean }) => void): () => void;
  /** Open this app's page in the Library, where the person can allow anything the app asks for. */
  openPage(): void;
}

const STATES = new Set<string>(["allowed", "once", "off", "organisation", "undeclared"]);
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

export function parseAccess(capability: string, v: unknown): AccessNow {
  const r = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const state = (STATES.has(r.state as string) ? r.state : "off") as AccessState;
  const until = time(r.until), again = time(r.askAgainAt);
  return {
    capability, state, ok: state === "allowed" || state === "once", canAsk: r.canAsk === true,
    ...(until !== undefined ? { until } : {}), ...(again !== undefined ? { askAgainAt: again } : {}),
    ...(r.answer === "no" || r.answer === "none" ? { answer: r.answer } : {}),
  };
}

/** What an `app.event` from the host says of this app's access, in the shape `mini.on("access")` has; `null` for any other event.
 *  A yes for one call is `ask`'s own answer, not an access that is back. */
export function accessHeard(e: unknown): AccessChange | null {
  const said = e as { name?: unknown; data?: unknown } | null | undefined;
  const d = (said?.name === "access" ? said.data : null) as { capability?: unknown; allowed?: unknown; once?: unknown } | null | undefined;
  if (typeof d?.capability !== "string" || typeof d.allowed !== "boolean" || d.once === true) return null;
  return d.allowed ? { lost: [], back: [d.capability] } : { lost: [d.capability], back: [] };
}

/** One line for a person after a no, that asks for nothing. */
export function accessSays(a: AccessNow): string {
  if (a.state === "organisation") return "Your organisation doesn't let apps do this.";
  if (a.state === "undeclared") return "This needs a newer version of the app.";
  if (a.answer === "none") return "Nobody answered, so nothing was changed. Try again when you're ready.";
  if (a.answer === "no") return "You said no, so nothing was changed. You can allow it on the app's page in the Library.";
  return "This isn't allowed now. You can allow it on the app's page in the Library.";
}

const refusedFor = (e: unknown, capability: string): boolean => {
  const err = e as { code?: unknown; detail?: { capability?: unknown } } | null;
  return err?.code === "capability_not_granted" && (err.detail?.capability === undefined || err.detail.capability === capability);
};

export interface AccessEvents {
  /** `app.event` from the host: an access began, or ended by itself. */
  host(cb: (e: MiniEvent) => void): () => void;
  /** The person's press in the shell (accessChange.ts). */
  shell(cb: (change: AccessChange) => void): () => void;
}

export function makeAccess(c: CapCaller, events: AccessEvents, openPage: () => void): MiniAccess {
  const check: MiniAccess["check"] = async (capability) => parseAccess(capability, await c.request("GET", `/api/v1/access?capability=${encodeURIComponent(capability)}`));
  const ask: MiniAccess["ask"] = async (capability, { reason }) => parseAccess(capability, await c.request("POST", "/api/v1/access/ask", { capability, reason }));
  return {
    check, ask, openPage,
    async use(capability, reason, run) {
      try { return { ok: true, value: await run() }; } catch (e) { if (!refusedFor(e, capability)) throw e; }
      const access = await ask(capability, { reason });
      if (!access.ok) return { ok: false, access, says: accessSays(access) };
      try { return { ok: true, value: await run() }; } catch (e) {
        // Taken back, or a yes for one call that another call of this app used first.
        if (!refusedFor(e, capability)) throw e;
        const now = await check(capability);
        return { ok: false, access: now, says: accessSays(now) };
      }
    },
    onChange(cb) {
      const each = (change: AccessChange) => {
        for (const capability of change.lost) cb({ capability, allowed: false });
        for (const capability of change.back) cb({ capability, allowed: true });
      };
      const offHost = events.host((e) => { const change = accessHeard(e); if (change) each(change); });
      const offShell = events.shell(each);
      return () => { offHost(); offShell(); };
    },
  };
}
