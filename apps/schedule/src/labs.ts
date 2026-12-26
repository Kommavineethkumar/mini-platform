// Schedule's own Labs switches, read from the app's settings (manifest.json) and followed live by App.tsx. The River keeps its
// own reader (river.ts). Every switch starts off, and anything but a plain `true` reads as off.
export interface Labs {
  /** "Find a time" (findTime.ts). */
  findTime: boolean;
  /** "Hold focus time" (holdFocus.ts). */
  holdFocus: boolean;
  /** "Second clock" (secondClock.ts). */
  secondClock: boolean;
  /** "Type an event" (typeEvent.ts). */
  typeEvent: boolean;
  /** "How full each day is" (dayLoad.ts). */
  dayLoad: boolean;
  /** "End a little early" (endEarly.ts). */
  endEarly: boolean;
  /** "Share when you are free" (shareFree.ts). */
  shareFree: boolean;
  /** "Everyone's day" (everyonesDay.ts). */
  everyonesDay: boolean;
  /** "To-dos from your notes" (overlays.ts). */
  noteTodos: boolean;
  /** "Fit my tasks into the week" (fitTasks.ts). */
  fitTasks: boolean;
  /** "Repeat a week" (repeatWeek.ts). */
  repeatWeek: boolean;
  /** "Dates from your apps" (appDates.ts). */
  appDates: boolean;
  /** "Time for your dates" (dateTime.ts): only with "Dates from your apps" on. */
  dateTime: boolean;
  /** "Tick off from Schedule" (`done` of a date, appDates.ts): only with "Dates from your apps" on. */
  dateDone: boolean;
  /** "Where the week went" (weekWent.ts). */
  weekWent: boolean;
  /** "Have things ready for a meeting" (bring.ts). */
  bring: boolean;
  /** "Get ready for what is next" (getReady.ts). */
  getReady: boolean;
  /** "Earlier times of a meeting" (earlier.ts). */
  earlier: boolean;
  /** "After a meeting" (followUp.ts). */
  afterwards: boolean;
  /** "While a meeting is on" (during.ts). */
  during: boolean;
  /** "My working hours" (workHours.ts). The hours themselves are read with `hoursOf`, which asks for this switch too. */
  workHours: boolean;
  /** "Your next steps" (nextSteps.ts). */
  nextSteps: boolean;
  /** "Find what was said" (saidFound.ts). */
  findSaid: boolean;
  /** "Catch up on meetings" (catchUp.ts). */
  catchUp: boolean;
  /** "Points to start from" (pointSets.ts). */
  pointSets: boolean;
  /** "Meetings on Board tasks" (addToTask.ts). */
  eventTasks: boolean;
  /** "Move the rest of the day" (restOfDay.ts). */
  restOfDay: boolean;
  /** "Plans that move with the day" (planShift.ts). */
  plansMove: boolean;
  /** "Days away" (daysAway.ts). */
  away: boolean;
}

export const NO_LABS: Labs = { findTime: false, holdFocus: false, secondClock: false, typeEvent: false, dayLoad: false, endEarly: false, shareFree: false, everyonesDay: false, noteTodos: false, fitTasks: false, repeatWeek: false, appDates: false, dateTime: false, dateDone: false, weekWent: false, bring: false, getReady: false, earlier: false, afterwards: false, during: false, nextSteps: false, findSaid: false, catchUp: false, pointSets: false, workHours: false, eventTasks: false, away: false, restOfDay: false, plansMove: false };

export function labsOf(settings: unknown): Labs {
  const s = typeof settings === "object" && settings !== null ? (settings as Record<string, unknown>) : {};
  return {
    findTime: s.labsFindTime === true, holdFocus: s.labsHoldFocus === true, secondClock: s.labsSecondClock === true,
    typeEvent: s.labsTypeEvent === true, dayLoad: s.labsDayLoad === true, endEarly: s.labsEndEarly === true,
    shareFree: s.labsShareFree === true, everyonesDay: s.labsEveryonesDay === true, noteTodos: s.labsNoteTodos === true, fitTasks: s.labsFitTasks === true,
    repeatWeek: s.labsRepeatWeek === true, appDates: s.labsAppDates === true, dateTime: s.labsAppDates === true && s.labsDateTime === true, dateDone: s.labsAppDates === true && s.labsDateDone === true, weekWent: s.labsWeekWent === true, bring: s.labsBring === true, getReady: s.labsGetReady === true, earlier: s.labsEarlier === true, afterwards: s.labsAfterwards === true, during: s.labsDuring === true, nextSteps: s.labsNextSteps === true, findSaid: s.labsFindSaid === true, catchUp: s.labsCatchUp === true, pointSets: s.labsPointSets === true, workHours: s.labsWorkHours === true, eventTasks: s.labsEventTasks === true, away: s.labsAway === true,
    restOfDay: s.labsRestOfDay === true,
    plansMove: s.labsPlansMove === true,
  };
}
