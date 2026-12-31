// MoldScript syntax tree. `p` is the source offset (line and column are computed only when an error or a frame needs them).
export type Pattern =
  | { type: "Id"; name: string; p: number }
  | { type: "ObjPat"; props: { key: string | Expr; computed: boolean; value: Pattern }[]; rest?: Pattern }
  | { type: "ArrPat"; elems: (Pattern | null)[]; rest?: Pattern }
  | { type: "Default"; target: Pattern; value: Expr };

export type Prop =
  | { kind: "init"; key: string | Expr; computed: boolean; value: Expr }
  | { kind: "spread"; value: Expr };

export interface FnNode {
  type: "Fn"; name: string; /** A function written as a value under a name, by which it can call itself. */ own?: true; params: Pattern[]; rest?: Pattern; body: Stmt[] | Expr;
  exprBody: boolean; arrow: boolean; async: boolean; p: number; end: number; src: string;
}

export type Expr =
  | { type: "Lit"; value: unknown }
  | { type: "Tpl"; quasis: string[]; exprs: Expr[] }
  | { type: "Regex"; source: string; flags: string; p: number }
  | { type: "Id"; name: string; p: number }
  | { type: "This" }
  | { type: "Arr"; elems: (Expr | null)[] }
  | { type: "Obj"; props: Prop[] }
  | FnNode
  | { type: "Unary"; op: string; arg: Expr; p: number }
  | { type: "Update"; op: "++" | "--"; prefix: boolean; arg: Expr; p: number }
  | { type: "Bin"; op: string; l: Expr; r: Expr; p: number }
  | { type: "Logic"; op: "&&" | "||" | "??"; l: Expr; r: Expr }
  | { type: "Assign"; op: string; target: Expr | Pattern; value: Expr; p: number }
  | { type: "Cond"; test: Expr; yes: Expr; no: Expr }
  | { type: "Call"; callee: Expr; args: Expr[]; optional: boolean; p: number }
  | { type: "New"; callee: Expr; args: Expr[]; p: number }
  | { type: "Member"; obj: Expr; prop: string | Expr; computed: boolean; optional: boolean; p: number }
  | { type: "Chain"; expr: Expr }
  | { type: "Seq"; exprs: Expr[] }
  | { type: "Spread"; arg: Expr }
  | { type: "Await"; arg: Expr; p: number };

export type Stmt =
  | { type: "Var"; kind: "var" | "let" | "const"; decls: { target: Pattern; init: Expr | null }[] }
  | { type: "FnDecl"; fn: FnNode }
  | { type: "Return"; arg: Expr | null }
  | { type: "If"; test: Expr; yes: Stmt; no: Stmt | null }
  | { type: "For"; init: Stmt | null; test: Expr | null; update: Expr | null; body: Stmt }
  | { type: "ForOf"; kind: "var" | "let" | "const"; target: Pattern; iter: Expr; body: Stmt; of: boolean }
  | { type: "While"; test: Expr; body: Stmt }
  | { type: "DoWhile"; test: Expr; body: Stmt }
  | { type: "Break" } | { type: "Continue" }
  | { type: "Throw"; arg: Expr; p: number }
  | { type: "Try"; block: Stmt[]; param: Pattern | null; handler: Stmt[] | null; finalizer: Stmt[] | null }
  | { type: "Switch"; disc: Expr; cases: { test: Expr | null; body: Stmt[] }[] }
  | { type: "Block"; body: Stmt[] }
  | { type: "Expr"; expr: Expr }
  | { type: "Empty" };

/** Line and column (1-based) of a source offset. */
export function lineCol(src: string, p: number): { line: number; col: number } {
  let line = 1; let last = -1;
  for (let i = src.indexOf("\n"); i >= 0 && i < p; i = src.indexOf("\n", i + 1)) { line++; last = i; }
  return { line, col: p - last };
}
