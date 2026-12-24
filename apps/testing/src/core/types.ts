// What Tests keeps and works with. No imports: shared by the view, the worker and the tests.

export const APP_ID = "dev.mini.testing";

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
export type Method = (typeof METHODS)[number];

/** A name and a value. `lost`: it held a secret, which is never saved, so the value has to be typed again. */
export interface Pair { id: string; name: string; value: string; off?: boolean; lost?: boolean }

export type BodyKind = "none" | "json" | "text" | "form";
export interface Body { kind: BodyKind; text: string; fields: Pair[]; lost?: boolean }

export type SignInAs = "none" | "bearer" | "basic" | "header" | "query";
/** How a request signs in: with a key in Vault (`item`; the host adds it, Tests never sees it) or with `secret`, kept in memory only. */
export interface SignIn { as: SignInAs; name: string; user: string; secret: string; item?: { id: string; label: string }; lost?: boolean }

export type Path = (string | number)[];
export type ValueKind = "text" | "number" | "flag" | "nothing" | "json";
export type CheckOn = "status" | "time" | "body" | "text" | "header";
export type CheckOp = "is" | "success" | "within" | "type" | "exists" | "missing" | "contains" | "atLeast";
/** One thing that has to stay true of an answer. `at` is the place in the answer as the JSON view names it (`$.user.name`). */
export interface Check { id: string; on: CheckOn; op: CheckOp; path?: Path; at?: string; name?: string; kind?: ValueKind; value: string; lost?: boolean }

/** After an answer, keep what is at `path` as the value `name` for the requests that follow. */
export interface Keep { id: string; name: string; path: Path; at?: string }

/** Something a page check asks for each time. `value` is empty while it is filled by itself: with this collection's value of the
 *  same name, else with what was recorded (`has` says there is such a thing; what it was stays with the Browser). */
export interface Blank { name: string; value: string; has?: boolean }
/** A page check recorded in the Browser, as a collection holds it. Its steps stay with the Browser. */
export interface PageRef { check: string; host: string; steps: number; blanks: Blank[] }

export interface Options { follow: boolean; ownCertificate: boolean; timeoutMs: number }

export interface Req {
  id: string; name: string; method: Method; url: string;
  headers: Pair[]; body: Body; signIn: SignIn; checks: Check[]; keeps: Keep[]; options: Options;
  /** Set: this row runs a page check in the Browser, and nothing above but the name is used. */
  page?: PageRef;
  /** Places in the answer that may differ between two servers (`$.teas[].price`, `header:cache-control`). Labs, "Compare two servers". */
  ignore?: string[];
}
export interface Collection { id: string; name: string; requests: Req[]; stopOnFail?: boolean }

export interface NamedValue { id: string; name: string; value: string; lost?: boolean }
export interface ValueSet { id: string; name: string; values: NamedValue[] }
export interface Values { sets: ValueSet[]; active: string }

/** What is asked of the host's `net.fetch/request`. */
export interface Wire {
  method: Method; url: string; headers: Record<string, string>; body?: string;
  followRedirects?: boolean; timeoutMs?: number; ownCertificate?: boolean;
  attach?: { itemId: string; as: "bearer" | "basic" | "header" | "query"; name?: string };
}
/** What `net.fetch/request` answers. The last three are absent on an older Mini. In `redirects`, `url` is where that one led. */
export interface WireAnswer {
  status: number; url: string; headers: Record<string, string>; body?: string; bodyBase64?: string;
  elapsedMs?: number; size?: number; redirects?: { status: number; url: string }[];
}
export interface Answer { status: number; url: string; headers: Record<string, string>; text?: string; base64?: string; ms: number; size: number; redirects: { status: number; url: string }[] }

let seq = 0;
export const newId = (prefix: string): string => `${prefix}${Date.now().toString(36)}${(seq++ % 1296).toString(36)}${Math.random().toString(36).slice(2, 7)}`;
