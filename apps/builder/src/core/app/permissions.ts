// Capability derivation for the html app engine (build plan §1.7). What an app may use comes from
// what its script actually does, never from what the model says it wants: the header's
// `permissions` list is only a hint. The result is bounded to the platform table (platform.ts).
// `storage.kv` and `notify` are granted by Mini without asking (AUTO_GRANTED in the contract), so
// with those alone a hostile script can at worst reach its own storage namespace and send its own
// notifications. `net.fetch` and `model` are not: the person is asked before the turn is kept
// (engine.ts `approve`), and again by Mini's install review. `net.fetch` comes with `sites`, the
// only websites the app may reach: each is an https address written as a literal inside a
// `mini.fetch(` call (reach.ts `fetchUse`), never a wildcard, a number address or a local name.
// Anything else that reaches outside the app (files, the model, the activity log) is not derived
// here: it must be declared with a reason and called (core/app/uses.ts), and the person is asked first.
// Pure: no DOM, no Preact.
import type { AppPermission } from "./format";
import { pagelessScripts } from "./jobs";
import { PLATFORM } from "./platform";
import { scriptType } from "./sanitize";
import { fetchUse } from "./reach";

export interface DerivedCaps {
  /** Every capability the app needs, in a fixed order. */
  caps: AppPermission[];
  /** The ones `prev` did not have. Non-empty means the person is asked before the change is kept. */
  added: AppPermission[];
  /** The websites the app reaches with `mini.fetch`: the `hosts` of its `net.fetch`. Empty without it. */
  sites: string[];
  /** The sites `prevSites` did not have. Non-empty means the person is asked, even when `net.fetch` itself is not new. */
  addedSites: string[];
}

/** Each capability and the script uses that need it (the platform table). Order here is the order of `caps`. */
const USES: ReadonlyArray<readonly [AppPermission, RegExp]> = PLATFORM.map((c) => [c.id, c.use] as const);

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
/** `type` values the browser runs as script. Anything else is a data block and cannot use anything. */
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript", "application/ecmascript"]);

/** The bodies of the page's runnable inline scripts and of its scheduled jobs (jobs.ts), joined. */
function scriptText(html: string): string {
  const bodies: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const type = scriptType(m[1] ?? "");
    if (JS_TYPES.has(type)) bodies.push(m[2] ?? "");
  }
  bodies.push(...pagelessScripts(html).map((j) => j.body));
  return bodies.join("\n");
}

/**
 * The capabilities `html` needs, and which of them are new since `prev`.
 * `_request` is the model's header list. It is taken so callers pass the header straight through,
 * but it never adds a capability: a request without a use is dropped, a use without a request is granted.
 */
export function deriveCaps(html: string, _request: readonly string[], prev: readonly string[], prevSites: readonly string[] = []): DerivedCaps {
  const script = scriptText(html);
  const sites = fetchUse(script).sites;
  // `net.fetch` with no site it could name reaches nothing, so it is not asked for.
  const caps = USES.filter(([cap, use]) => use.test(script) && (cap !== "net.fetch" || sites.length > 0)).map(([cap]) => cap);
  return { caps, added: caps.filter((c) => !prev.includes(c)), sites, addedSites: sites.filter((s) => !prevSites.includes(s)) };
}

/** The websites an app's page reaches (its `net.fetch` hosts). */
export function appSites(html: string): string[] {
  return fetchUse(scriptText(html)).sites;
}
