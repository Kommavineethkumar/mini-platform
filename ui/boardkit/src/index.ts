// The board kit: an agent describes a session board as data; this checks it, merges changes into it and draws its objects as SVG text.
// Nothing here needs a page. Painting on a canvas is in paint.ts.
export * from "./types";
export { amount, day, shares } from "./amounts";
export { faceSvg, PICTURES } from "./art";
export { CATALOG, KINDS, picture } from "./catalog";
export { type CardFace, cardSvg, cardWords, type Cut, type Look, type Measure, stateWords } from "./card";
export { check, isId } from "./check";
export { CLOSEUPS, type Closeup, type CloseupLook, drawCloseup, drawCode, type Drawing, noticed, readCloseup, trips } from "./closeup";
export { compose, FILM_MAX, filmGuide, filmOf, filmOfSteps, fitFilm, mergeScenes, readScenes, type Said, type Scene, sceneSchema, shorten, validFilm } from "./film";
export { guide } from "./guide";
export { merge } from "./merge";
export { CABLES, FACES } from "./palette";
export { boxes, CARD_WIDTH, type Cell, type Cells, place } from "./place";
export { type Cable, type Point, route } from "./route";
export { schema } from "./schema";
export { read, tidy } from "./tidy";
export { CHECK_WORDS, LINK_WORDS, MAX, STEP_WORDS } from "./words";
