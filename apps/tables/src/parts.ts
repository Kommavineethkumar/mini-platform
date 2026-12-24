// The one place Tables takes the shared package's working parts from, so where they come from is said once.
// STAND-INS: until ui/tables has its reader, its question engine and its grid, these three lines point at ./standin. To swap in the
// real ones, use the paths in the comments and delete the folder src/standin (nothing else imports it).
export { openTable, withCells } from "./standin/file"; // "@mini/tables/file"
export { find, order } from "./standin/ask"; // "@mini/tables/ask"
export { Grid } from "./standin/view"; // "@mini/tables/view"
