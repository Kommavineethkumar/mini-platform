// Theme backdrop editor (Labs, `labs.backdrop`): what Save does, apart from the dialog. A person's own pack gets the new
// backdrop in place. A pack that ships with Mini or came installed cannot be changed, so Save adds a copy of it as the
// person's own, with the new backdrop, and chooses it. Either way the file goes through every check a theme file meets
// (state/themePack.ts), so the editor cannot write what an imported file could not.
import { backdropFile, type PackBackdrop } from "../../state/backdrop";
import { PACK_NAME_MAX, USER_PACKS_LS, USER_PACKS_V2_LS, addUserPack, allPacks, isUserPack, packFile, userPacks, type PackResult, type ThemePack } from "../../state/themePack";

const ID_MAX = 31;

/** The id and name a copy of `pack` takes: `<id>-own` (then `-own-2`, …) and "<Name> (yours)", inside the format's limits. */
export function copyNames(pack: ThemePack, taken: ReadonlySet<string>): { id: string; name: string } {
  const base = `${pack.id.slice(0, ID_MAX - 4)}-own`;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base.slice(0, ID_MAX - String(n).length - 1)}-${n}`;
  const suffix = " (yours)";
  return { id, name: `${pack.name.slice(0, PACK_NAME_MAX - suffix.length)}${suffix}` };
}

/** `pack` as a theme file with `backdrop` in place of its own (an empty block removes it). */
export function withBackdrop(pack: ThemePack, backdrop: PackBackdrop, rename?: { id: string; name: string }): { kind: "pack"; theme: Record<string, unknown> } {
  const file = packFile(pack);
  const theme: Record<string, unknown> = { ...file.theme, ...(rename ?? {}) };
  delete theme.backdrop;
  const block = backdropFile(backdrop);
  if (Object.keys(block).length) theme.backdrop = block;
  return { kind: "pack", theme };
}

/** Whether every pack of the person's own is in this device's storage now: format 1 packs under `USER_PACKS_LS`, format 2 packs under `USER_PACKS_V2_LS`. Saving keeps a pack for this window even when storage refuses it (private mode, full disk). */
export function packsKept(): boolean {
  try {
    const ids = new Set<unknown>();
    for (const key of [USER_PACKS_LS, USER_PACKS_V2_LS]) {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (!Array.isArray(stored)) return false;
      for (const f of stored) ids.add(f && typeof f === "object" ? ((f as { theme?: { id?: unknown } }).theme?.id) : undefined);
    }
    return userPacks.value.every((p) => ids.has(p.id));
  } catch { return false; }
}

/** Save `backdrop` on `pack`: in place for the person's own pack, else on a new copy. The pack that was saved is returned. */
export function saveBackdrop(pack: ThemePack, backdrop: PackBackdrop): PackResult & { copied?: boolean } {
  if (isUserPack(pack.id)) return addUserPack(withBackdrop(pack, backdrop));
  const r = addUserPack(withBackdrop(pack, backdrop, copyNames(pack, new Set(allPacks.value.map((p) => p.id)))));
  return r.ok ? { ...r, copied: true } : r;
}
