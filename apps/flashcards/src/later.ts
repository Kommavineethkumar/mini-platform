/// <reference types="vite/client" />
// What Flashcards reads after its first screen: the decks open without a deck's own page and the ways to practise, which are
// read soon after.
import { laterPart } from "@mini/kit";

export const AddView = laterPart(() => import("./AddView").then((m) => m.AddView), { soon: true });
export const DeckView = laterPart(() => import("./DeckView").then((m) => m.DeckView), { soon: true });
export const MatchView = laterPart(() => import("./MatchView").then((m) => m.MatchView), { soon: true });
export const ProgressView = laterPart(() => import("./ProgressView").then((m) => m.ProgressView), { soon: true });
export const ReviewView = laterPart(() => import("./ReviewView").then((m) => m.ReviewView), { soon: true });
export const TestView = laterPart(() => import("./TestView").then((m) => m.TestView), { soon: true });

export const ImportDialog = laterPart(() => import("./ImportDialog").then((m) => m.ImportDialog));
export const RoundView = laterPart(() => import("./RoundView").then((m) => m.RoundView));
export const OwnRoundView = laterPart(() => import("./OwnRound").then((m) => m.OwnRoundView));
export const SuggestView = laterPart(() => import("./SuggestView").then((m) => m.SuggestView));
export const SetTime = laterPart(() => import("./TimeView").then((m) => m.SetTime));

// Tests draw these and look at once; read one by one, since some lead to each other. One that a test cannot read says so when it is
// drawn. Left out of the build.
if (import.meta.env.MODE === "test") for (const part of [AddView, DeckView, ImportDialog, MatchView, ProgressView, ReviewView, TestView, RoundView, OwnRoundView, SuggestView, SetTime]) await part.ready().catch(() => {});
