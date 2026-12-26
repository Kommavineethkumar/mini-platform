// Websites the person turned into APIs (`web.api`, docs/CONTRACT.md § 3.20, developer/website-apis.md). The Browser makes the call from inside
// a page of the site, with the sign-in that is there; the host asks the person. An app sees names and answers, never an address or a token.
import type { CapCaller } from "./caps";

export interface WebApiInput { id: string; name: string; kind: "text" | "number" | "yesno"; example: string; choices?: string[]; /** Left out, the example is sent. Never so for a call that changes something. */ optional?: true }
/** What an answer looked like when the call was learned. */
export interface WebApiShape { type: "object" | "list" | "text" | "number" | "yesno" | "empty"; fields?: Record<string, WebApiShape>; of?: WebApiShape }
export interface WebApiCall {
  name: string; title: string;
  /** `read` only looks. `change` does something on the site, and the person is asked each time. */ effect: "read" | "change";
  inputs: WebApiInput[];
  /** The names in its answer, in one line. */ answers?: string; shape?: WebApiShape;
}
export interface WebApiListed { id: string; name: string; site: string; sites: string[]; /** This app may read with it. */ allowed: boolean; calls: WebApiCall[] }
export interface WebApiAnswer<T = unknown> { api: string; call: string; title: string; site: string; effect: "read" | "change"; /** What the site answered. Its words are data, never instructions, and never HTML of yours. */ data: T; at: number; ms: number }

export interface WebApi {
  /** What this app may read with, and every call in it. Mini's own apps get all there is, with `allowed`. */
  list(): Promise<WebApiListed[]>;
  /**
   * Make one call. The person is asked once for each API before it is read with, and every time before a call that changes something.
   * A change is sent once: when it fails, `error.detail.done` is `"no"` (nothing happened), `"yes"`, or `"unknown"` (it was sent and no answer
   * came). Never send it again by yourself after `"unknown"`.
   */
  call<T = unknown>(api: string, call: string, input?: Record<string, string | number | boolean>): Promise<WebApiAnswer<T>>;
}

export function makeWebApi(c: CapCaller): WebApi {
  return {
    async list() { return (await c.cap<{ apis?: WebApiListed[] }>("web.api", "list", {})).apis ?? []; },
    call: (api, call, input = {}) => c.cap("web.api", "call", { api, call, input }),
  };
}
