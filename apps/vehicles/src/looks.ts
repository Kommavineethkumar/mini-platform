// The small picture a row starts with, the same on the page and in "Costs and mileage".
import { type KindPicture, pictureOf } from "@mini/kit";
import { fileCheckGlyph, fuelGlyph, wrenchGlyph, zapPlugGlyph } from "@mini/kit/src/parts/homeGlyphs";
import type { Fuel } from "./core";

const FILL: KindPicture = { glyph: fuelGlyph, tone: "orange" }, CHARGE: KindPicture = { glyph: zapPlugGlyph, tone: "green" };
/** For a paper or a piece of work whose name says nothing the kit knows. */
const PAPER: KindPicture = { glyph: fileCheckGlyph, tone: "blue" }, WORK: KindPicture = { glyph: wrenchGlyph, tone: "violet" };

export const fillLook = (fuel: Fuel): KindPicture => (fuel === "kwh" ? CHARGE : FILL);
export const paperLook = (what: string): KindPicture => pictureOf(what, PAPER);
export const workLook = (what: string): KindPicture => pictureOf(what, WORK);
