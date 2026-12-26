// Collections of apps in the command bar: the Library's page of them, and each one by its name (docs/design/library-collections.md).
// Spread into frame/commands.ts, which hands names starting `collections.` to `runCollectionCommand`.
import { allCollections, wireCollections } from "../state/collections";
import { isRuntimeWindow, openCore, paletteOpen } from "../state/store";

export const COLLECTION_PREFIX = "collections.";
const ALL = "collections.all", OPEN = "collections.open:";
type Row = { name: string; title: string; sub: string; keywords: string[]; icon: string; available: () => boolean };
const available = () => !isRuntimeWindow;

export function collectionPaletteCommands(): Row[] {
  wireCollections();
  return [
    { name: ALL, title: "Collections", sub: "Apps that are good together, and the collections you made", keywords: ["collection", "collections", "apps", "library", "set", "bundle", "group", "together", "add"], icon: "layers", available },
    ...allCollections.value.map((c) => ({
      name: `${OPEN}${c.id}`, title: `Collection: ${c.name}`, sub: c.about ?? `Your collection of ${c.apps.length} ${c.apps.length === 1 ? "app" : "apps"}`, icon: "layers", available,
      // Its name is found by the title. As keywords the name's words would lead before an app they stand for ("code" is the Editor).
      keywords: ["collection", "apps", "library", ...(c.words?.split(" ") ?? [])],
    })),
  ];
}

export function runCollectionCommand(name: string): boolean {
  const id = name === ALL ? "all" : allCollections.peek().find((c) => `${OPEN}${c.id}` === name)?.id;
  if (!id) return false;
  paletteOpen.value = false;
  openCore("library", id === "all" ? "collections" : `collection/${id}`, { collection: id, at: Date.now() });
  return true;
}
