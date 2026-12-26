// Code help (Labs, `labsCode`): a program's message as one plain sentence, only for the messages this file is sure of. The names
// and types are the message's own, in backticks; the message itself always stands under the sentence, so nothing is lost when a
// sentence is shorter than the truth. Anything that does not match word for word gets no sentence. Pure.

type Rule = [code: string, pattern: RegExp, words: (...parts: string[]) => string];

const LONGEST = 70;
/** A name or a type from a message, as the sentence shows it. */
const n = (raw: string): string => { const s = raw.replace(/\s+/g, " ").trim(); return `\`${s.length > LONGEST ? `${s.slice(0, LONGEST - 1)}…` : s}\``; };
const things = (count: string, one: string): string => (count === "1" ? `1 ${one}` : count === "0" ? `no ${one}s` : `${count.replace("-", " to ")} ${one}s`);
/** `a`, `b` and `c`, from a list a program wrote with commas. */
const names = (list: string): string => { const all = list.split(/, (?:and )?| and /).map((x) => n(x.replace(/^[`'"]|[`'"]$/g, ""))); return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all[0] ?? ""; };
const nothing = (type: string): string | null => (type === "undefined" || type === "null" ? type : /\| (undefined|null)$/.exec(type)?.[1] ?? null);
/** What is there and what is needed, and when the only trouble is that it can be missing, that. */
const mismatch = (is: string, needs: string): string => {
  const none = nothing(is);
  if (none && is.replace(/ \| (undefined|null)$/, "") === needs) return `This can be \`${none}\`, and ${n(needs)} is needed here. Check for that first.`;
  return `This is ${n(is)}, but ${n(needs)} is needed here.`;
};
/** "integer" as "an integer": rustc names some types in words. */
const aThing = (words: string): string => `${/^[aeiou]/.test(words) ? "an" : "a"} ${words}`;
const missingFile = (name: string): string => (/^\.{0,2}\//.test(name) || name === "." || name === ".." ? `There is no file ${n(name)} to import, looking from this one.` : `The package ${n(name)} was not found. It may not be installed.`);
const maybe = (name: string, none: string) => `${n(name)} can be ${none} here. Check for that before using it.`;
const thisMaybe = (none: string) => `This can be ${none} here. Check for that before using it.`;
const unknownName = (name: string) => `${n(name)} is not known here. Check the spelling, or import or declare it.`;
const NO_ANY = "so mistakes with it can't be found. Give it a type.";
const NUMBER = "Arithmetic needs numbers here.";

const TYPESCRIPT: Rule[] = [
  ["2304", /^Cannot find name '(.+)'\.$/, unknownName],
  ["2552", /^Cannot find name '(.+)'\. Did you mean '(.+)'\?$/, (a, b) => `${n(a)} is not known here. Did you mean ${n(b)}?`],
  ["2305", /^Module '"?(.+?)"?' has no exported member '(.+)'\.$/, (a, b) => `${n(a)} has nothing called ${n(b)} to import.`],
  ["2724", /^'"?(.+?)"?' has no exported member named '(.+)'\. Did you mean '(.+)'\?$/, (a, b, c) => `${n(a)} has nothing called ${n(b)} to import. Did you mean ${n(c)}?`],
  ["1192", /^Module '"?(.+?)"?' has no default export\.$/, (a) => `${n(a)} has no default export. Import a name from it in curly brackets instead.`],
  ["2307", /^Cannot find module '(.+)' or its corresponding type declarations\.$/, missingFile],
  ["2306", /^File '(.+)' is not a module\.$/, (a) => `${n(a.slice(a.lastIndexOf("/") + 1))} exports nothing, so there is nothing to import from it.`],
  ["7016", /^Could not find a declaration file for module '(.+?)'\. '.+' implicitly has an 'any' type\.$/, (a) => `The package ${n(a)} says nothing about its types, so how it is used can't be checked.`],
  ["2322", /^Type '(.+)' is not assignable to type '(.+)'\.$/, mismatch],
  ["2820", /^Type '(.+)' is not assignable to type '(.+)'\. Did you mean '(.+)'\?$/, (a, b, c) => `${mismatch(a, b)} Did you mean ${n(c)}?`],
  ["2345", /^Argument of type '(.+)' is not assignable to parameter of type '(.+)'\.$/, mismatch],
  ["2339", /^Property '(.+?)' does not exist on type '(.+)'\.$/, (a, b) => `${n(b)} has nothing called ${n(a)}.`],
  ["2551", /^Property '(.+?)' does not exist on type '(.+)'\. Did you mean '(.+)'\?$/, (a, b, c) => `${n(b)} has nothing called ${n(a)}. Did you mean ${n(c)}?`],
  ["2554", /^Expected (\d+(?:-\d+)?) arguments?, but got (\d+)\.$/, (a, b) => `This call needs ${things(a, "argument")}, and it has ${things(b, "argument").replace("no arguments", "none")}.`],
  ["2555", /^Expected at least (\d+) arguments?, but got (\d+)\.$/, (a, b) => `This call needs at least ${things(a, "argument")}, and it has ${things(b, "argument").replace("no arguments", "none")}.`],
  ["2531", /^Object is possibly 'null'\.$/, () => thisMaybe("null")],
  ["2532", /^Object is possibly 'undefined'\.$/, () => thisMaybe("undefined")],
  ["2533", /^Object is possibly 'null' or 'undefined'\.$/, () => thisMaybe("null or undefined")],
  ["18047", /^'(.+)' is possibly 'null'\.$/, (a) => maybe(a, "null")],
  ["18048", /^'(.+)' is possibly 'undefined'\.$/, (a) => maybe(a, "undefined")],
  ["18049", /^'(.+)' is possibly 'null' or 'undefined'\.$/, (a) => maybe(a, "null or undefined")],
  ["18046", /^'(.+)' is of type 'unknown'\.$/, (a) => `It is not known what ${n(a)} is here. Check what it is before using it.`],
  ["6133", /^'(.+)' is declared but its value is never read\.$/, (a) => `Nothing uses ${n(a)}.`],
  ["6192", /^All imports in import declaration are unused\.$/, () => "Nothing uses what this line imports."],
  ["6196", /^'(.+)' is declared but never used\.$/, (a) => `Nothing uses ${n(a)}.`],
  ["7006", /^Parameter '(.+)' implicitly has an 'any' type\.$/, (a) => `${n(a)} has no type, ${NO_ANY}`],
  ["7031", /^Binding element '(.+)' implicitly has an 'any' type\.$/, (a) => `${n(a)} has no type, ${NO_ANY}`],
  ["7005", /^Variable '(.+)' implicitly has an '.+' type\.$/, (a) => `${n(a)} has no type, ${NO_ANY}`],
  ["2741", /^Property '(.+?)' is missing in type '(.+)' but required in type '(.+)'\.$/, (a, _, c) => `${n(a)} is missing here: ${n(c)} needs it.`],
  ["2739", /^Type '.+' is missing the following properties from type '(.+)': (.+)$/, (b, c) => `${names(c)} are missing here: ${n(b)} needs them.`],
  ["2740", /^Type '.+' is missing the following properties from type '(.+)': (.+), and (\d+) more\.$/, (b, c, d) => `${c.split(", ").map(n).join(", ")} and ${d} more are missing here: ${n(b)} needs them.`],
  ["2353", /^Object literal may only specify known properties, and '(.+?)' does not exist in type '(.+)'\.$/, (a, b) => `${n(b)} has nothing called ${n(a)}.`],
  ["2561", /^Object literal may only specify known properties, but '(.+?)' does not exist in type '(.+)'\. Did you mean to write '(.+)'\?$/, (a, b, c) => `${n(b)} has nothing called ${n(a)}. Did you mean ${n(c)}?`],
  ["2349", /^This expression is not callable\.$/, () => "This is not a function, so it can't be called."],
  ["2351", /^This expression is not constructable\.$/, () => "This is not a class, so `new` can't make one."],
  ["2355", /^A function whose declared type is neither 'undefined', 'void', nor 'any' must return a value\.$/, () => "This function says that it gives something back, but it has no `return`."],
  ["2366", /^Function lacks ending return statement and return type does not include 'undefined'\.$/, () => "This function can come to its end without giving anything back."],
  ["7030", /^Not all code paths return a value\.$/, () => "This function gives something back in some cases and nothing in others."],
  ["2300", /^Duplicate identifier '(.+)'\.$/, (a) => `${n(a)} is declared twice.`],
  ["2451", /^Cannot redeclare block-scoped variable '(.+)'\.$/, (a) => `${n(a)} is declared twice.`],
  ["2588", /^Cannot assign to '(.+)' because it is a constant\.$/, (a) => `${n(a)} is a \`const\`, so it can't be given a new value.`],
  ["2540", /^Cannot assign to '(.+)' because it is a read-only property\.$/, (a) => `${n(a)} can only be read, not changed.`],
  ["2454", /^Variable '(.+)' is used before being assigned\.$/, (a) => `${n(a)} may have no value yet here.`],
  ["2448", /^Block-scoped variable '(.+)' used before its declaration\.$/, (a) => `${n(a)} is used before the line that declares it.`],
  ["2564", /^Property '(.+)' has no initializer and is not definitely assigned in the constructor\.$/, (a) => `${n(a)} may never get a value. Give it one here or in the constructor.`],
  ["2367", /^This comparison appears to be unintentional because the types '(.+)' and '(.+)' have no overlap\.$/, (a, b) => `This is always the same answer: ${n(a)} and ${n(b)} can never be equal.`],
  ["2362", /^The left-hand side of an arithmetic operation must be of type /, () => NUMBER],
  ["2363", /^The right-hand side of an arithmetic operation must be of type /, () => NUMBER],
  ["2365", /^Operator '(.+?)' cannot be applied to types '(.+)' and '(.+)'\.$/, (a, b, c) => `${n(a)} does not work between ${n(b)} and ${n(c)}.`],
  ["2341", /^Property '(.+)' is private and only accessible within class '(.+)'\.$/, (a, b) => `${n(a)} is private: only the code of ${n(b)} can use it.`],
  ["1005", /^'(.+)' expected\.$/, (a) => `${n(a)} is missing here, or something before it is not closed.`],
  ["1109", /^Expression expected\.$/, () => "Something is missing here: a value, a name or a call."],
  ["1002", /^Unterminated string literal\.$/, () => "This text is never closed: a quote is missing."],
  ["1160", /^Unterminated template literal\.$/, () => "This text is never closed: a backtick is missing."],
  ["1308", /^'await' expressions are only allowed within async functions and at the top levels of modules\.$/, () => "`await` only works in an `async` function. Write `async` before this one."],
  ["18004", /^No value exists in scope for the shorthand property '(.+)'\. /, unknownName],
  ["1484", /^'(.+)' is a type and must be imported using a type-only import when /, (a) => `${n(a)} is only a type. Write \`import type\` for it.`],
  ["2693", /^'(.+)' only refers to a type, but is being used as a value here\.$/, (a) => `${n(a)} is only a type: there is no value with that name to use here.`],
  ["6385", /^'(.+)' is deprecated\.$/, (a) => `${n(a)} still works, but its makers ask you to use something else.`],
  ["7027", /^Unreachable code detected\.$/, () => "This never runs."],
];

const RUST: Rule[] = [
  ["E0425", /^cannot find (?:value|function|type|struct|trait|macro|tuple struct.*?|crate) `(.+?)` in (?:this scope|the crate root)/, unknownName],
  ["E0412", /^cannot find type `(.+?)` in this scope/, unknownName],
  ["E0433", /^(?:failed to resolve: use of (?:undeclared|unresolved) (?:type|crate or module|module or unlinked crate)|cannot find (?:type|module or crate|module|crate)) `(.+?)`/, unknownName],
  ["E0432", /^unresolved import `(.+?)`/, (a) => `There is nothing at ${n(a)} to import. Check the spelling, or whether \`Cargo.toml\` names the crate.`],
  ["E0308", /^(?:mismatched types\n)?expected (?:(?:[a-z-]+ )*`(.+?)`|([a-z -]+?)), found (?:(?:[a-z-]+ )*`(.+?)`|([a-z -]+))$/m, (a, a2, b, b2) => `This is ${b ? n(b) : aThing(b2)}, but ${a ? n(a) : aThing(a2)} is needed here.`],
  ["E0382", /^(?:borrow|use) of (?:partially )?moved value: `(.+?)`/, (a) => `${n(a)} was given away earlier, so it can't be used again. Pass \`&${a}\` or a clone there to keep it.`],
  ["E0499", /^cannot borrow `(.+?)` as mutable more than once at a time/, (a) => `${n(a)} is already lent out to be changed, and only one place can change it at a time.`],
  ["E0502", /^cannot borrow `(.+?)` as mutable because it is also borrowed as immutable/, (a) => `${n(a)} can't be changed here: something further down still reads it as it was.`],
  ["E0502", /^cannot borrow `(.+?)` as immutable because it is also borrowed as mutable/, (a) => `${n(a)} can't be read here: something further down still changes it.`],
  ["E0505", /^cannot move out of `(.+?)` because it is borrowed/, (a) => `${n(a)} can't be given away here: something further down still uses a reference to it.`],
  ["E0506", /^cannot assign to `(.+?)` because it is borrowed/, (a) => `${n(a)} can't get a new value here: something further down still uses a reference to it.`],
  ["E0596", /^cannot borrow `(.+?)` as mutable, as it is not declared as mutable/, (a) => `${n(a)} can't be changed. Declare it with \`mut\` to allow it.`],
  ["E0594", /^cannot assign to `(.+?)`, as `(.+?)` is not declared as mutable/, (_, b) => `${n(b)} can't be changed. Declare it with \`mut\` to allow it.`],
  ["E0384", /^cannot assign twice to immutable variable `(.+?)`/, (a) => `${n(a)} already has a value and can't get another. Declare it with \`mut\` to allow it.`],
  ["E0381", /^used binding `(.+?)` isn't initialized/, (a) => `${n(a)} has no value yet here.`],
  ["E0597", /^`(.+?)` does not live long enough/, (a) => `${n(a)} is gone before the reference to it is last used.`],
  ["E0515", /^cannot return (?:reference to|value referencing) (?:local variable|function parameter) `(.+?)`/, (a) => `${n(a)} is gone when this function ends, so a reference to it can't be given back. Give back the value itself.`],
  ["E0373", /^closure may outlive the current function, but it borrows `(.+?)`/, (a) => `This closure can run after ${n(a)} is gone. Write \`move\` before it to let it keep the value.`],
  ["E0106", /^missing lifetime specifier/, () => "This reference needs a lifetime: it has to say what it is borrowed from."],
  ["E0599", /^no (?:method|function or associated item|associated item|associated function|associated function or constant|variant or associated item)(?: named `(.+?)`)? found for (?:.+? )?`(.+?)` in the current scope/, (a, b) => (a ? `${n(b)} has nothing called ${n(a)}.` : `${n(b)} does not have this.`)],
  ["E0609", /^no field `(.+?)` on type `(.+?)`/, (a, b) => `${n(b)} has no field called ${n(a)}.`],
  ["E0560", /^struct `(.+?)` has no field named `(.+?)`/, (a, b) => `${n(a)} has no field called ${n(b)}.`],
  ["E0063", /^missing fields? (.+?) in initializer of `(.+?)`/, (a, b) => `${names(a)} ${/ and |, /.test(a) ? "are" : "is"} missing here: ${n(b)} needs ${/ and |, /.test(a) ? "them" : "it"}.`],
  ["E0061", /^this (?:function|method|struct|enum variant) takes (\d+) arguments? but (\d+) arguments? (?:was|were) supplied/, (a, b) => `This call needs ${things(a, "argument")}, and it has ${things(b, "argument").replace("no arguments", "none")}.`],
  ["E0277", /^`(.+?)` doesn't implement `(.+?)`/, (a, b) => (/\bDisplay$/.test(b) ? `${n(a)} can't be shown as text with \`{}\`. \`{:?}\` works for types that derive \`Debug\`.` : /\bDebug$/.test(b) ? `${n(a)} can't be shown with \`{:?}\`. Derive \`Debug\` for it to allow it.` : `${n(a)} can't do what ${n(b)} asks for.`)],
  ["E0277", /^the trait bound `(.+?): (.+?)` is not satisfied/, (a, b) => `This needs a type that has ${n(b)}, and ${n(a)} does not.`],
  ["E0004", /^non-exhaustive patterns: (.+?) not covered/, (a) => `This \`match\` does not say what to do for ${names(a)}.`],
  ["E0603", /^(?:.+?) `(.+?)` is private/, (a) => `${n(a)} is private to its module. It needs \`pub\` to be used here.`],
  ["E0616", /^field `(.+?)` of (?:struct|union) `(.+?)` is private/, (a, b) => `The field ${n(a)} of ${n(b)} is private to its module.`],
  ["E0046", /^not all trait items implemented, missing: (.+)$/m, (a) => `${names(a)} still ${/, /.test(a) ? "have" : "has"} to be written here: the trait asks for ${/, /.test(a) ? "them" : "it"}.`],
  ["E0428", /^the name `(.+?)` is defined multiple times/, (a) => `${n(a)} is declared twice.`],
  ["E0614", /^type `(.+?)` cannot be dereferenced/, (a) => `${n(a)} is not a reference, so \`*\` has nothing to follow.`],
  ["E0369", /^binary operation `(.+?)` cannot be applied to type `(.+?)`/, (a, b) => `${n(b)} does not know what ${n(a)} means.`],
  ["E0282", /^type annotations needed/, () => "The type here can't be worked out. Write it down, as in `let x: Type`."],
  ["unused_variables", /^unused variable: `(.+?)`/, (a) => `Nothing uses ${n(a)}.`],
  ["unused_variables", /^variable `(.+?)` is assigned to, but never used/, (a) => `${n(a)} is given a value, but nothing uses it.`],
  ["unused_imports", /^unused imports?: (.+)$/m, (a) => `Nothing uses ${names(a)}.`],
  ["unused_mut", /^variable does not need to be mutable/, () => "This never changes, so it does not need `mut`."],
  ["unused_must_use", /^unused `Result` that must be used/, () => "This can fail, and the failure is not looked at. Handle it, or write `let _ =` to say that it is all right."],
  ["dead_code", /^.+? `(.+?)` is never (?:used|constructed|read)/, (a) => `Nothing uses ${n(a)}.`],
  ["unreachable_code", /^unreachable (?:statement|expression)/, () => "This never runs."],
];

const PYTHON: Rule[] = [
  ["reportMissingImports", /^Import "(.+)" could not be resolved$/, (a) => `The module ${n(a)} was not found. It may not be installed for the Python this folder uses.`],
  ["reportMissingModuleSource", /^Import "(.+)" could not be resolved from source/, (a) => `The types of ${n(a)} are known, but the module itself is not installed for the Python this folder uses.`],
  ["reportAttributeAccessIssue", /^"(.+)" is unknown import symbol$/, (a) => `There is nothing called ${n(a)} there to import.`],
  ["reportAttributeAccessIssue", /^Cannot access attribute "(.+?)" for class "(.+)"$/m, (a, b) => `${n(b)} has nothing called ${n(a)}.`],
  ["reportAttributeAccessIssue", /^Cannot assign to attribute "(.+?)" for class "(.+)"\n\s*"(.+)" is not assignable to "(.+)"$/, (a, _, c, d) => `This is ${n(c)}, but ${n(a)} takes ${n(d)}.`],
  ["reportCallIssue", /^Arguments? missing for parameters? (.+)$/, (a) => `This call leaves out ${names(a)}.`],
  ["reportCallIssue", /^Expected (\d+) positional arguments?$/, (a) => `This call has too many values: it takes ${things(a, "value")} without a name.`],
  ["reportCallIssue", /^No parameter named "(.+)"$/, (a) => `What is called here takes nothing named ${n(a)}.`],
  ["reportArgumentType", /^Argument of type "(.+)" cannot be assigned to parameter "(.+?)" of type "(.+)" in function "(.+)"$/m, (a, b, c) => `This is ${n(a)}, but ${n(b)} takes ${n(c)}.`],
  ["reportAssignmentType", /^Type "(.+)" is not assignable to declared type "(.+)"$/m, (a, b) => `This is ${n(a)}, but it is declared as ${n(b)}.`],
  ["reportReturnType", /^Type "(.+)" is not assignable to return type "(.+)"$/m, (a, b) => `This gives back ${n(a)}, but the function says that it gives back ${n(b)}.`],
  ["reportReturnType", /^Function with declared return type "(.+)" must return value on all code paths$/m, (a) => `This function says that it gives back ${n(a)}, but it can end without a \`return\`.`],
  ["reportUndefinedVariable", /^"(.+)" is not defined$/, unknownName],
  ["reportOptionalMemberAccess", /^"(.+)" is not a known attribute of "None"$/, (a) => `This can be \`None\` here, and \`None\` has no ${n(a)}. Check for that first.`],
  ["reportOptionalSubscript", /^Object of type "None" is not subscriptable$/, () => "This can be `None` here. Check for that before taking a part of it."],
  ["reportOptionalIterable", /^Object of type "None" cannot be used as iterable value$/, () => "This can be `None` here. Check for that before going through it."],
  ["reportOptionalOperand", /^Operator "(.+)" not supported for "None"$/, () => "This can be `None` here. Check for that first."],
  ["reportOptionalCall", /^Object of type "None" cannot be called$/, () => "This can be `None` here. Check for that before calling it."],
  ["reportPossiblyUnbound", /^"(.+)" is possibly unbound$/, (a) => `${n(a)} may have no value here: a path to this line never sets it.`],
  ["reportOperatorIssue", /^Operator "(.+?)" not supported for types "(.+)" and "(.+)"$/m, (a, b, c) => `${n(a)} does not work between ${n(b)} and ${n(c)}.`],
  ["reportIndexIssue", /^"__getitem__" method not defined on type "(.+)"$/, (a) => `${n(a)} has no parts to take with square brackets.`],
  ["reportUnusedExpression", /^Expression value is unused$/, () => "This line works something out and does nothing with it."],
  ["reportUnusedCoroutine", /^Result of async function call is not used/, () => "This starts nothing: an async function runs only with `await`."],
  ["reportSelfClsParameterName", /^Instance methods should take a "self" parameter$/, () => "The first name in a method's brackets should be `self`."],
  ["reportRedeclaration", /declaration "(.+)" is obscured by a declaration of the same name$/, (a) => `${n(a)} is declared again further down, so this one is never used.`],
  ["", /^"(.+)" is not accessed$/, (a) => `Nothing uses ${n(a)}.`],
  ["", /^"(.)" was not closed$/, (a) => `This ${n(a)} is never closed.`],
];

const BY_SERVER: Record<string, Rule[]> = { typescript: TYPESCRIPT, rust: RUST, python: PYTHON };
export const RULES: Readonly<Record<string, readonly Rule[]>> = BY_SERVER;
/** pyright says "Variable" at the end of two of its rules' names in newer versions. */
const codeOf = (code: string | undefined): string => (code ?? "").replace(/^(reportPossiblyUnbound)Variable$/, "$1");

/** One plain sentence for a message, or null. `server` is the id in servers.ts. */
export function plainWords(server: string, code: string | undefined, message: string): string | null {
  const text = message.replace(/\u00a0/g, " ").trim(), own = codeOf(code);
  // The first line is the message; what follows says more about it, and only a few rules read that.
  const first = text.split("\n")[0] ?? "";
  for (const [c, pattern, words] of BY_SERVER[server] ?? []) {
    if (c !== own) continue;
    const m = pattern.exec(pattern.multiline || pattern.source.includes("\\n") ? text : first);
    if (!m) continue;
    // A name with a backtick in it would break the sentence's own marks.
    if (m.slice(1).some((part) => part?.includes("`") && c !== "E0063" && c !== "E0046" && c !== "E0004" && c !== "unused_imports")) return null;
    return words(...m.slice(1).map((part) => part ?? ""));
  }
  return null;
}

/** A sentence cut at its backticks: every second piece is a name. */
export const wordParts = (words: string): string[] => words.split("`");
/** The sentence for a screen reader and the status bar. */
export const spoken = (words: string): string => words.replaceAll("`", "");
