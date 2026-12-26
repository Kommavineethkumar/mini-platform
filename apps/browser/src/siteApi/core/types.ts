// A website as an API: what a page asks its own site for, kept so that Mini can ask the same again (docs/design/website-apis.md). It is
// data, never code: which address, what is sent, which parts may be filled in, and where in the page the values stand that only the page
// knows (a token, a session). Such a value itself is never kept, shown or given to anyone: it is looked up in the page, by the page, each time.

/** Where the page keeps a value. Names and places only. */
export type Place =
  | { in: "cookie"; name: string; /** Written with %XX there, plain in the call. */ dec?: true }
  | { in: "local" | "session"; key: string; path?: string[] }
  | { in: "meta"; name: string }
  | { in: "field"; name: string; /** The form it is in, by where it sends to. */ form?: string }
  /** JSON in a <script>: by its id, else the first that has the path. */
  | { in: "json"; id?: string; path: string[] }
  | { in: "global"; path: string[] }
  /** In the text of a script on the page, between these words. */
  | { in: "text"; before: string; after: string }
  /** In the answer of a read that goes first (`before`). */
  | { in: "answer"; call: string; path: string[] }
  /** Made anew for each call. */
  | { in: "new"; as: "uuid" | "ms" | "s" };

/** A blank in what is sent: `in` is filled by the caller, `at` by the page. */
export type Slot = { $mini: "in"; id: string; as?: "number" | "yesno" } | { $mini: "at"; id: string; before?: string; after?: string };
export type Val = null | boolean | number | string | Val[] | { [key: string]: Val } | Slot;
export const isSlot = (v: unknown): v is Slot => !!v && typeof v === "object" && ((v as Slot).$mini === "in" || (v as Slot).$mini === "at");

export type Body = { kind: "json"; value: Val } | { kind: "form" | "multipart"; value: [string, Val][] } | { kind: "text"; value: string };
export interface Send {
  method: string;
  /** `https://api.shop.example`. A caller can never change it. */ origin: string;
  /** The parts between the slashes. */ path: Val[];
  query: [string, Val][];
  headers: [string, Val][];
  body?: Body;
  /** Whether the site's cookies go along, as the page asked for. */ cookies: "omit" | "same-origin" | "include";
}

export type InputKind = "text" | "number" | "yesno";
export interface ApiInput { id: string; name: string; kind: InputKind; example: string; choices?: string[]; /** May be left out: the example is sent then. Never for a call that changes something. */ optional?: true }

/** What the answer looks like, for whoever calls it and to notice when the site changed. */
export interface Shape { type: "object" | "list" | "text" | "number" | "yesno" | "empty"; fields?: Record<string, Shape>; of?: Shape }
export interface AnswerLook { kind: "json" | "page" | "text" | "none"; shape?: Shape; /** The names an answer has always had. */ keys?: string[] }

/** `read` only looks. `change` does something on the site: it is asked about, and never sent twice. */
export type Effect = "read" | "change";
export interface ApiCall {
  /** How it is called: `cancel_order`. One of a kind in its API. */ name: string;
  title: string;
  effect: Effect;
  inputs: ApiInput[];
  send: Send;
  at: Record<string, Place>;
  /** Reads that go first, for a value in their answer. */ before: { id: string; send: Send }[];
  /** The page it was learned on. */ page: string;
  /** Any address of the site will do as the place to call from, so the page itself need not load. */ light: boolean;
  answer: AnswerLook;
  madeAt: number;
}

export interface SiteApi {
  v: 1;
  /** `shop.example`, or `shop.example-2` for a second one. */ id: string;
  /** This one and no other: a yes is given to it, not to whatever has its name in another workspace, another profile or later on. */ uid: string;
  name: string;
  /** The page's own origin: calls are made from there. */ origin: string;
  /** Whose sign-in it is: the person's (in one of their profiles) or that of the Agent's own tabs. */
  as: { who: "person"; profile?: string } | { who: "agent" };
  /** The browser engine whose sign-in it is, when it is not the usual one. */ engine?: string;
  /** Mini's Agent may read with it, and ask to change with it. */ agent: boolean;
  calls: ApiCall[];
  createdAt: number; changedAt: number;
}

export const API_LIMITS = {
  apis: 60, calls: 40, inputs: 20, places: 20, before: 3, name: 60, title: 80, text: 8000, bodyBytes: 60_000, answerBytes: 1_500_000,
  /** Calls to one site in a minute, by everybody. */ aMinute: 60,
  loadMs: 25_000, callMs: 30_000,
} as const;

/** Why a call brought nothing, as every caller gets it. */
export type ApiProblem = "signed_out" | "site_changed" | "refused" | "slow_down" | "site_error" | "slow" | "offline" | "no_window" | "blocked" | "too_large" | "unknown";
/** Whether a change took place. `unknown`: it was sent and no answer came. */
export type Done = "yes" | "no" | "unknown";
