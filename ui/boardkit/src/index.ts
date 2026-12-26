// The board kit: an agent describes a session board as data; this checks it, merges changes into it and draws its objects as SVG text.
// Nothing here needs a page. Painting on a canvas is in paint.ts.
export * from "./types";
export { amount, day, shares } from "./amounts";
export { faceSvg, gateSvg, HELPERS, type Mood, PICTURES } from "./art";
export { CATALOG, KINDS, picture } from "./catalog";
export { type CardFace, cardSvg, cardWords, type Cut, type Look, type Measure, stateWords } from "./card";
export { cardsOf, type Description, type Drawer, drawn, type PersonEdit, withEdit } from "./change";
export { check, isId } from "./check";
export { CLOSEUP_MAX, CLOSEUPS, type Closeup, type CloseupKind, noticed, readCloseup, trips } from "./closeup";
export { type CloseupLook, drawCloseup, drawCode, type Drawing } from "./closeupDraw";
export { compose, FILM_MAX, filmGuide, filmOf, filmOfSteps, fitFilm, mergeScenes, readScenes, type Said, type Scene, sceneSchema, shorten, validFilm } from "./film";
export { guide } from "./guide";
export { type BoardKit, checkKit, contrast, dress, type Face, faint, fromScene, isHex, type Kind, KIT, type KitLook, lookOfKit, type Scene as KitScene, stillScene, wrongColor } from "./kit";
export { type Label, labels } from "./labels";
export { adopt, checkMade, checkMades, drawMade, isMade, MADE, MADE_COLORS, MADE_FACES, type MadeColor, type MadeFace, type MadeMoves, type MadeObject, type MadeShape, madeValues, SHAPES } from "./made";
export { merge } from "./merge";
export { type Outline, outlines } from "./outlines";
export { CABLES, FACES } from "./palette";
export { boxes, CARD_WIDTH, type Cell, type Cells, place } from "./place";
export { type Cable, type Point, route } from "./route";
export { schema } from "./schema";
export { read, tidy } from "./tidy";
export { CHECK_WORDS, LINK_WORDS, MAX, STEP_WORDS } from "./words";
