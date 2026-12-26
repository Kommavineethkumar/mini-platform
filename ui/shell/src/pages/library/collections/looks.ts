// The pictures and colours a collection can have, with the words that name them in the form.
import { HOME_TONES, type HomeTone } from "@mini/kit";
import { bookOpenGlyph, briefcaseGlyph, cameraGlyph, filePenGlyph, gamepadGlyph, giftGlyph, graduationGlyph, heartGlyph, houseGlyph, laptopOutlineGlyph, luggageGlyph, musicNoteGlyph, pawGlyph, potGlyph, sproutGlyph, walletGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { COLLECTION_ICONS, type CollectionIcon } from "../../../state/collectionsModel";

type Picture = { label: string } & ({ glyph: string } | { icon: "star" | "users" });
const PICTURES: Record<CollectionIcon, Picture> = {
  star: { label: "Star", icon: "star" }, house: { label: "House", glyph: houseGlyph }, wallet: { label: "Wallet", glyph: walletGlyph },
  graduation: { label: "Graduation cap", glyph: graduationGlyph }, briefcase: { label: "Briefcase", glyph: briefcaseGlyph }, luggage: { label: "Suitcase", glyph: luggageGlyph },
  pen: { label: "Pen", glyph: filePenGlyph }, laptop: { label: "Laptop", glyph: laptopOutlineGlyph }, heart: { label: "Heart", glyph: heartGlyph },
  book: { label: "Book", glyph: bookOpenGlyph }, pot: { label: "Cooking pot", glyph: potGlyph }, music: { label: "Music", glyph: musicNoteGlyph },
  game: { label: "Game controller", glyph: gamepadGlyph }, camera: { label: "Camera", glyph: cameraGlyph }, paw: { label: "Paw", glyph: pawGlyph },
  sprout: { label: "Plant", glyph: sproutGlyph }, people: { label: "People", icon: "users" }, gift: { label: "Gift", glyph: giftGlyph },
};
/** What `KindTile` draws for it. */
export const pictureOfIcon = (icon: CollectionIcon): { glyph?: string; icon?: "star" | "users" } => PICTURES[icon];
export const ICON_CHOICES: readonly { value: CollectionIcon; label: string }[] = COLLECTION_ICONS.map((value) => ({ value, label: PICTURES[value].label }));
export const TONE_CHOICES: readonly { value: HomeTone; label: string }[] = HOME_TONES.map((value) => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) }));
