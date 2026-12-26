// Every ready-made app's spec, in one place for the composer and the tests. Read only when an app is used or pictured.
import { HOME } from "./home";
import { PEOPLE } from "./people";
import type { ReadySpec } from "./spec";
import { TRADE } from "./trade";
import { UPKEEP } from "./upkeep";
import { WORK } from "./work";

export const SPECS: readonly ReadySpec[] = [...WORK, ...HOME, ...PEOPLE, ...TRADE, ...UPKEEP];
