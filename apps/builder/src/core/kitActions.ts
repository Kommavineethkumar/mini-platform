// Portable Board Kit actions for Builder (`builder.kit.list.v1`, `builder.kit.create.v1`, `builder.kit.undo.v1`).
// Backed by Builder's own `localKitShelf` so Agent, Creative, and Builder can create and discover Board Kits
// even when Canvas is not installed, turned off, or unreachable.
import { checkKit, type BoardKit } from "@mini/boardkit";
import { isStill, leftAs } from "@mini/sdk/undo";
import { slug } from "@mini/types/agentSetup";
import { COLOR_SETS } from "./kitMake";
import { localKitShelf, type BrokenKit } from "./kitShelf";
import type { KvLike } from "./persist";

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
const invalid = (message: string) => fail("invalid_input", message);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneLine = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const KIT_ID = /^[a-z0-9][a-z0-9.-]{0,63}$/;

export interface BuilderKitListInput {
  inUse?: boolean;
}

export interface BuilderKitListOutput {
  kits: BoardKit[];
  using: string | null;
  broken?: BrokenKit[];
}

export interface BuilderKitCreateInput {
  kit?: unknown;
  id?: string;
  name?: string;
  palette?: string;
  words?: Record<string, string>;
  use?: boolean;
}

export interface BuilderKitCreateOutput {
  saved: true;
  kit: { id: string; name: string; using: boolean };
  open: { app: "dev.mini.builder"; view: "main"; params: { start: "boardkit" } };
  undo: { action: "builder.kit.undo.v1"; input: Record<string, unknown>; title: string };
}

export interface BuilderKitUndoOutput {
  undone: boolean;
  restored: boolean;
}

/** `builder.kit.list.v1`: list Board Kits kept in Builder's own shelf (contract-compatible with `canvas.kit.list.v1`). */
export async function listBuilderKits(kv: KvLike, raw?: unknown): Promise<BuilderKitListOutput> {
  const input = isObj(raw) ? (raw as BuilderKitListInput) : {};
  const listed = await localKitShelf(kv).list();
  if (input.inUse === true) {
    const active = listed.using ? listed.kits.find((k) => k.id === listed.using) : undefined;
    return { kits: active ? [active] : [], using: active?.id ?? null };
  }
  return {
    kits: [...listed.kits].sort((a, b) => a.name.localeCompare(b.name)),
    using: listed.using ?? null,
    ...(listed.broken?.length ? { broken: listed.broken } : {}),
  };
}

function buildKitFromInput(input: BuilderKitCreateInput): BoardKit {
  if (input.kit !== undefined) {
    const checked = checkKit(input.kit);
    if ("wrong" in checked) throw invalid(checked.wrong[0] ?? "This board kit could not be validated.");
    return checked.kit;
  }
  const name = oneLine(input.name, 40);
  if (!name) throw invalid("Give the board kit a name (or pass a complete kit object).");
  const rawId = oneLine(input.id, 64).toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "");
  const id = (rawId && KIT_ID.test(rawId) ? rawId : slug(name).replace(/_/g, "-")) || "board-kit";
  const paletteName = oneLine(input.palette, 40);
  const palette = paletteName
    ? COLOR_SETS.find((c) => c.name.toLowerCase() === paletteName.toLowerCase())
    : COLOR_SETS[0];
  if (paletteName && !palette) {
    throw invalid(`Choose a colour palette from: ${COLOR_SETS.map((c) => c.name).join(", ")}.`);
  }
  const words = isObj(input.words)
    ? Object.fromEntries(
        Object.entries(input.words)
          .filter(([, v]) => typeof v === "string" && v.trim())
          .map(([k, v]) => [k, oneLine(v, 24)]),
      )
    : undefined;
  const candidate: Record<string, unknown> = {
    v: 1,
    id,
    name,
    ...(palette && Object.keys(palette.colors).length ? { colors: { ...palette.colors } } : {}),
    ...(words && Object.keys(words).length ? { words } : {}),
  };
  const checked = checkKit(candidate);
  if ("wrong" in checked) throw invalid(checked.wrong[0] ?? "This board kit could not be validated.");
  return checked.kit;
}

/** `builder.kit.create.v1`: create or update a validated Board Kit in Builder's shelf with conflict-safe undo. */
export async function createBuilderKit(kv: KvLike, raw: unknown): Promise<BuilderKitCreateOutput> {
  const input = isObj(raw) ? (raw as BuilderKitCreateInput) : {};
  const kit = buildKitFromInput(input);
  const use = input.use === true;
  const shelf = localKitShelf(kv);
  const before = await shelf.list();
  const prevKit = before.kits.find((k) => k.id === kit.id) ?? null;
  const prevUsing = before.using ?? null;

  await shelf.save(kit, use);
  const nextUsing = use ? kit.id : prevUsing;
  const expected = leftAs({ kit: JSON.stringify(kit), using: nextUsing ?? "" });

  const prevPayload =
    prevKit && JSON.stringify(prevKit).length <= 5000
      ? prevKit
      : prevKit
        ? {
            v: 1 as const,
            id: prevKit.id,
            name: prevKit.name,
            ...(prevKit.colors ? { colors: prevKit.colors } : {}),
            ...(prevKit.words ? { words: prevKit.words } : {}),
          }
        : undefined;

  const undoInput: Record<string, unknown> = {
    id: kit.id,
    expected,
    ...(prevPayload ? { prevKit: prevPayload } : {}),
    ...(prevUsing !== nextUsing ? { prevUsing } : {}),
  };

  return {
    saved: true,
    kit: { id: kit.id, name: kit.name, using: nextUsing === kit.id },
    open: { app: "dev.mini.builder", view: "main", params: { start: "boardkit" } },
    undo: {
      action: "builder.kit.undo.v1",
      input: undoInput,
      title: prevKit ? `Put the "${kit.name}" board kit back` : `Remove the "${kit.name}" board kit again`,
    },
  };
}

/** `builder.kit.undo.v1`: take back a `builder.kit.create.v1` change when the kit was not edited since. */
export async function undoBuilderKit(kv: KvLike, raw: unknown): Promise<BuilderKitUndoOutput> {
  const input = isObj(raw) ? raw : {};
  const id = typeof input.id === "string" ? input.id.trim() : "";
  if (!KIT_ID.test(id)) throw invalid("This board kit cannot be taken back from here.");
  const shelf = localKitShelf(kv);
  const now = await shelf.list();
  const currentKit = now.kits.find((k) => k.id === id) ?? null;
  const currentUsing = now.using ?? null;

  if (!isStill(input.expected, { kit: currentKit ? JSON.stringify(currentKit) : "", using: currentUsing ?? "" })) {
    throw fail("conflict", "This board kit was changed since, so it was left as it is.");
  }

  let restored = false;
  if (input.prevKit !== undefined && input.prevKit !== null) {
    const checked = checkKit(input.prevKit, { kept: true });
    if ("kit" in checked) {
      await shelf.save(checked.kit, false);
      restored = true;
    }
  } else if (currentKit) {
    await shelf.remove(id);
  }

  if ("prevUsing" in input) {
    const targetUsing = typeof input.prevUsing === "string" && KIT_ID.test(input.prevUsing) ? input.prevUsing : null;
    await shelf.use(targetUsing);
  }

  return { undone: restored || Boolean(currentKit), restored };
}
