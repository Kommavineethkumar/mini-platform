// The parts of the host's HTTP API the editor's browser tests answer by hand, shaped as the real host answers them.
// Route: `POST /api/v1/cap/{capability}/{op}` (crates/mini-host/src/api.rs, `cap_call`), whose body is the capability's
// JSON reply as is; an error is `{ error: { code, message } }` with the code's HTTP status (crates/mini-host/src/error.rs).
import { isDeepStrictEqual } from "node:util";

/** `{ capability, op }` of a `/api/v1/cap/{capability}/{op}` request; throws, naming the URL, for any other route. */
export function capRoute(url) {
  const m = /\/api\/v1\/cap\/([^/]+)\/([^/?]+)$/.exec(new URL(url).pathname);
  if (!m) throw new Error(`fake host: no route for ${url}`);
  return { capability: decodeURIComponent(m[1]), op: decodeURIComponent(m[2]) };
}

const invalid = (message) => ({ status: 400, body: { error: { code: "invalid_input", message } } });

// Session writes are guarded. File drafts additionally compare their prior revision.
export const editorStorageOp = (op, args) => typeof args.expectedWorkspace === "string" &&
  (["getGuarded", "setGuarded", "deleteGuarded"].includes(op) ||
    (op === "compareExchange" && args.key?.startsWith("mini.editor.fileDraft.v2:")));

/**
 * `storage.kv` for one app in `workspace`, as crates/mini-caps/src/kv.rs answers it: the guarded ops need
 * `expectedWorkspace`, and any op given one refuses when it is not the caller's workspace.
 */
export function fakeKv(workspace) {
  const store = new Map();
  const call = (op, args = {}) => {
    if (op.endsWith("Guarded") && args.expectedWorkspace === undefined) return invalid("storage.kv requires expectedWorkspace");
    if (args.expectedWorkspace !== undefined && args.expectedWorkspace !== workspace) {
      return invalid("storage.kv workspace changed; retry in the original workspace");
    }
    const key = () => {
      if (typeof args.key !== "string" || args.key === "") throw Object.assign(new Error("bad key"), { reply: invalid("`key` must be a non-empty string") });
      return args.key;
    };
    try {
      switch (op) {
        case "get": case "getGuarded": return { status: 200, body: { value: store.has(key()) ? store.get(key()) : null } };
        case "set": case "setGuarded": store.set(key(), args.value ?? null); return { status: 200, body: { ok: true } };
        case "delete": case "deleteGuarded": store.delete(key()); return { status: 200, body: { ok: true } };
        case "compareExchange": {
          const k = key(), { expected, replacement } = args;
          if (typeof expected?.present !== "boolean" || typeof replacement?.present !== "boolean") return invalid("missing revision");
          const swapped = expected.present === store.has(k) && (!expected.present || isDeepStrictEqual(expected.value, store.get(k)));
          if (swapped) {
            if (replacement.present) store.set(k, replacement.value);
            else store.delete(k);
          }
          return { status: 200, body: { swapped } };
        }
        case "list": case "listGuarded": {
          const prefix = typeof args.prefix === "string" ? args.prefix : "";
          return { status: 200, body: { keys: [...store.keys()].filter((k) => k.startsWith(prefix)).sort() } };
        }
        default: throw new Error(`fake host: storage.kv has no op ${op}`);
      }
    } catch (e) {
      if (e.reply) return e.reply;
      throw e;
    }
  };
  return { store, call };
}

/** Answer a captured request with `{ status, body }` as JSON. */
export const fulfillJson = (route, { status, body }) =>
  route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });

/**
 * `host.fs` watch and unwatch: the editor follows the folders of its open files through live watches. This fake host
 * never sends a change event. Returns the reply, or null when `op` is neither.
 */
export function fakeFsWatch(op) {
  if (op === "watch") return { status: 200, body: { watchId: "w1" } };
  if (op === "unwatch") return { status: 200, body: {} };
  return null;
}
