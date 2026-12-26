// The surfaces of one conversation. A message either applies whole or changes nothing: the next state is
// built aside, validated, and only then swapped in, so a reader never sees half of an update.
import { basicCatalog, type Catalog } from "./catalog";
import { isObject, setAt } from "./pointer";
import type { ComponentDef, Json, JsonObject } from "./types";
import { addComponents, validateDataModel, validateSurface } from "./validate";

/** One surface as it stands. Every change makes a new object; nothing in it is mutated afterwards. */
export interface SurfaceState {
  readonly surfaceId: string;
  readonly catalogId: string;
  /** Empty until the first components arrive; a surface without "root" draws nothing. */
  readonly components: ReadonlyMap<string, ComponentDef>;
  readonly dataModel: JsonObject;
  /** Only on a surface that is, or was, drawn while it was written (live.ts). */
  readonly drawing?: Drawing;
}

/** What the renderer has to know about a surface that is still being written. */
export interface Drawing {
  /** All of it is there and has passed the final check. Until then no button works. */
  readonly checked: boolean;
  /** It will not go on: the answer ended before the surface did. */
  readonly stopped: boolean;
  /** The parts that are written to their end and right by themselves: a field in one can be filled in already. */
  readonly ready: ReadonlySet<string>;
  /** How often each part has been replaced by another one, by id; a part that never was is left out. */
  readonly revs: ReadonlyMap<string, number>;
  /** The part whose words are arriving now, and the property they belong to ("" between two). */
  readonly writing?: { readonly id: string; readonly prop: string };
}

/** What the renderer reads a surface from: a store, or one that is still being written. */
export interface SurfaceSource {
  get(surfaceId: string): SurfaceState | undefined;
  /** A local write from an input, at an RFC 6901 pointer. False when the surface or the path does not exist. */
  setData(surfaceId: string, path: string, value: Json): boolean;
  /** Called after every change (or only changes to `surfaceId` when given); returns the unsubscribe function. */
  subscribe(listener: () => void, surfaceId?: string): () => void;
}

export type ApplyResult = { ok: true; surfaceId: string } | { ok: false; errors: string[] };

export interface SurfaceStore extends SurfaceSource {
  /** Apply one A2UI agent-to-renderer message (parsed JSON of any shape). On failure nothing has changed. */
  apply(message: unknown): ApplyResult;
  ids(): string[];
}

const KINDS = ["createSurface", "updateComponents", "updateDataModel", "deleteSurface"];
const fail = (...errors: string[]): ApplyResult => ({ ok: false, errors });

export function createSurfaceStore(catalog: Catalog = basicCatalog): SurfaceStore {
  const surfaces = new Map<string, SurfaceState>();
  const globalListeners = new Set<() => void>();
  const surfaceListeners = new Map<string, Set<() => void>>();
  const changed = (surfaceId: string) => {
    const scoped = surfaceListeners.get(surfaceId);
    if (scoped && scoped.size > 0) for (const l of [...scoped]) l();
    if (globalListeners.size > 0) for (const l of [...globalListeners]) l();
  };

  /** The state `kind` leads to (null: the surface goes away), or the sentences saying why it cannot. */
  function next(kind: string, body: JsonObject, surfaceId: string): SurfaceState | null | string[] {
    const now = surfaces.get(surfaceId);
    if (kind === "createSurface") {
      if (now) return [`Surface "${surfaceId}" already exists. Send updateComponents, or deleteSurface first.`];
      if (body.catalogId !== undefined && body.catalogId !== catalog.id) return [`This renderer has one catalog. Use "catalogId":"${catalog.id}".`];
      if (body.dataModel !== undefined && !isObject(body.dataModel)) return ['"dataModel" must be an object.'];
      const components = new Map<string, ComponentDef>();
      const errors = body.components === undefined ? [] : addComponents(components, body.components);
      const state = { surfaceId, catalogId: catalog.id, components, dataModel: body.dataModel ?? {} };
      return errors.length ? errors : check(state);
    }
    if (!now) return [`Surface "${surfaceId}" does not exist. Send createSurface first.`];
    if (kind === "deleteSurface") return null;
    if (kind === "updateComponents") {
      const components = new Map(now.components);
      const errors = addComponents(components, body.components);
      return errors.length ? errors : check({ ...now, components });
    }
    if (body.value === undefined) return ['updateDataModel needs a "value". null deletes what is at the path.'];
    if (body.path !== undefined && typeof body.path !== "string") return ['"path" must be a JSON Pointer such as "/items/0".'];
    const written = setAt(now.dataModel, body.path ?? "", body.value);
    if (written === undefined) return [`Nothing can be written at "path":${JSON.stringify(body.path)}. Use a JSON Pointer such as "/items/0" that runs through objects and lists.`];
    // null for the whole model empties it, as null anywhere else deletes.
    const dataModel = written ?? {};
    return isObject(dataModel) ? checkData({ ...now, dataModel }) : ["The whole data model must be an object."];
  }

  function check(state: SurfaceState): SurfaceState | string[] {
    const errors = validateSurface(state.components, state.dataModel, catalog);
    return errors.length ? errors : state;
  }

  function checkData(state: SurfaceState): SurfaceState | string[] {
    const errors = validateDataModel(state.components, state.dataModel, catalog);
    return errors.length ? errors : state;
  }

  function apply(message: unknown): ApplyResult {
    if (!isObject(message) || message.version !== "1.0") return fail('A message must be an object with "version":"1.0".');
    const keys = Object.keys(message).filter((k) => k !== "version");
    const kind = keys[0];
    const body = message[kind];
    if (keys.length !== 1 || !KINDS.includes(kind) || !isObject(body)) return fail(`A message must hold exactly one of ${KINDS.join(", ")}, as an object.`);
    const surfaceId = body.surfaceId;
    if (typeof surfaceId !== "string" || !surfaceId) return fail(`${kind} needs a "surfaceId".`);
    const state = next(kind, body, surfaceId);
    if (Array.isArray(state)) return fail(...state);
    if (state) surfaces.set(surfaceId, state);
    else surfaces.delete(surfaceId);
    changed(surfaceId);
    return { ok: true, surfaceId };
  }

  return {
    apply(message) {
      // Parsed JSON cannot throw here; a hand-built value can (a cycle, or nesting deep enough to exhaust the stack).
      try {
        return apply(message);
      } catch {
        return fail("The message could not be read. Send plain JSON.");
      }
    },
    get: (surfaceId) => surfaces.get(surfaceId),
    ids: () => [...surfaces.keys()],
    setData(surfaceId, path, value) {
      const now = surfaces.get(surfaceId);
      const dataModel = now && setAt(now.dataModel, path, value);
      if (!now || !isObject(dataModel)) return false;
      surfaces.set(surfaceId, { ...now, dataModel });
      changed(surfaceId);
      return true;
    },
    subscribe(listener, surfaceId) {
      if (surfaceId !== undefined) {
        let set = surfaceListeners.get(surfaceId);
        if (!set) {
          set = new Set();
          surfaceListeners.set(surfaceId, set);
        }
        set.add(listener);
        return () => {
          set.delete(listener);
          if (set.size === 0) surfaceListeners.delete(surfaceId);
        };
      }
      globalListeners.add(listener);
      return () => globalListeners.delete(listener);
    },
  };
}
