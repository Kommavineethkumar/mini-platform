// A question to start a day's note from (Journal): offered, never asked twice, and only written when the person takes it.
// They fit any day, also one written down later, so none of them says "today".
export const QUESTIONS: readonly string[] = [
  "What went well?",
  "What is worth remembering about this day?",
  "Who did you spend time with?",
  "What made you laugh or smile?",
  "What was on your mind most?",
  "What did you learn?",
  "What was harder than you expected?",
  "What are you glad you did?",
  "Where did you go, and what did you see?",
  "What did you eat that was good?",
  "What would you like more of?",
  "What can wait?",
  "What helped you?",
  "What did you make, mend or finish?",
  "What did someone say that stayed with you?",
  "What was the best quiet moment?",
  "What are you looking forward to?",
  "What did you read, watch or listen to?",
  "What surprised you?",
  "What would you tell a friend about this day?",
  "What gave you energy, and what took it?",
  "What are you thankful for?",
  "What did you put off, and why?",
  "What small thing was nice?",
];
/** The question for a day: the same one each time that day is looked at. `more`: how many times another was asked for. */
export function questionFor(day: string, more = 0): string {
  const n = Number(day.replace(/-/g, "")) || 0;
  return QUESTIONS[(n * 7 + Math.floor(n / 100) * 5 + more) % QUESTIONS.length] ?? "What went well?";
}
/** A question as it stands in a note: words in bold on a line of their own, then room to answer. */
export const questionLine = (question: string): string => `**${question}**`;
const LINES = new Set(QUESTIONS.map(questionLine));
/** A line that holds only a question from here: not something the person wrote. */
export const isQuestion = (line: string): boolean => LINES.has(line.trim());
/** The note with the question at its end, ready for the answer. */
export function withQuestion(text: string, question: string): string {
  const body = text.replace(/\s+$/, "");
  return `${body}${body ? "\n\n" : ""}${questionLine(question)}\n\n`;
}
