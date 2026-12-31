// How an open Vault learns that another app saved a login, or that another view of Vault changed something: the worker or that view
// writes when that was, and the write itself is the news.
// Only a time is kept. Never which login, its site or a name.
export const SAVED_KEY = "login-saved";
