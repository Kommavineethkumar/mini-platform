// Capability derivation for the html app engine (build plan §1.7). What an app may use comes from
// what its script actually does, never from what the model says it wants: the header's
// `permissions` list is only a hint. The result is bounded to `storage.kv` and `notify`, which
// Mini grants without asking (AUTO_GRANTED in the contract), so a hostile script can at worst
// reach its own storage namespace and send its own notifications.
// Anything that reaches outside the app (the internet, files, a model, the activity log) is not derived here: it must be
// declared with a reason and called, and the person is asked first (core/app/uses.ts).
// Pure: no DOM, no Preact.
import type { AppPermission } from "./format";

export interface DerivedCaps {
  /** Every capability the app needs, in a fixed order. */
  caps: AppPermission[];
  /** The ones `prev` did not have. Non-empty means the person is asked before the change is kept. */
  added: AppPermission[];
}

/** Each capability and the script uses that need it. Order here is the order of `caps`. */
const USES: ReadonlyArray<readonly [AppPermission, RegExp]> = [
  ["storage.kv", /(?<![\w$])(?:localStorage|sessionStorage)(?![\w$])/],
  ["notify", /(?<![\w$])Notification(?![\w$])|(?<![\w$.])mini\s*\.\s*notify(?![\w$])/],
];

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const TYPE_RE = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
/** `type` values the browser runs as script. Anything else is a data block and cannot use anything. */
const JS_TYPES = new Set(["", "text/javascript", "application/javascript", "module", "text/ecmascript", "application/ecmascript"]);

/** The bodies of the page's runnable inline scripts, joined. */
function scriptText(html: string): string {
  const bodies: string[] = [];
  for (const m of html.matchAll(SCRIPT_RE)) {
    const t = TYPE_RE.exec(m[1] ?? "");
    const type = (t?.[1] ?? t?.[2] ?? t?.[3] ?? "").trim().toLowerCase();
    if (JS_TYPES.has(type)) bodies.push(m[2] ?? "");
  }
  return bodies.join("\n");
}

/**
 * The capabilities `html` needs, and which of them are new since `prev`.
 * `_request` is the model's header list. It is taken so callers pass the header straight through,
 * but it never adds a capability: a request without a use is dropped, a use without a request is granted.
 */
export function deriveCaps(html: string, _request: readonly string[], prev: readonly string[]): DerivedCaps {
  const script = scriptText(html);
  const caps = USES.filter(([, use]) => use.test(script)).map(([cap]) => cap);
  return { caps, added: caps.filter((c) => !prev.includes(c)) };
}
