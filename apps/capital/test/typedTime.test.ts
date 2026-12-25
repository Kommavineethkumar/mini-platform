import { expect, it } from "vitest";
import { typedTime } from "../src/typedTime";

it.each([
  ["Write the report 2pm", "Write the report", "14:00"], ["Call Sam at 9:30 am", "Call Sam", "09:30"], ["Lunch, 12 PM", "Lunch", "12:00"], ["Night shift 12am", "Night shift", "00:00"],
  ["Review at 14:30", "Review", "14:30"], ["Standup at 9:05", "Standup", "09:05"], ["Yoga 6 p.m.", "Yoga", "18:00"],
])("%s", (text, words, time) => { expect(typedTime(text)).toEqual({ words, time }); });

it("leaves numbers alone that may be something else", () => {
  for (const t of ["2pm", "Read chapter 2", "Run 5:30", "Meet at 3", "Call from 9am to 11am", "Finish before 5pm", "Shift 9-11am", "Fix the 3pm bug", "At 25:00", "Route 13pm", ""]) expect(typedTime(t), t).toBeNull();
});
