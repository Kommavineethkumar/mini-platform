// Recursive-descent parser for MoldScript: JavaScript without classes, getters/setters, labels, generators, modules or `with`.
import type { Expr, FnNode, Pattern, Prop, Stmt } from "./ast";
import { lex, SyntaxErr, type Tok } from "./lex";

const BIN_PREC: Record<string, number> = {
  "??": 1, "||": 2, "&&": 3, "|": 4, "^": 5, "&": 6, "==": 7, "!=": 7, "===": 7, "!==": 7,
  "<": 8, ">": 8, "<=": 8, ">=": 8, instanceof: 8, in: 8, "<<": 9, ">>": 9, ">>>": 9, "+": 10, "-": 10, "*": 11, "/": 11, "%": 11, "**": 12,
};
const ASSIGN_OPS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**=", "&=", "|=", "^=", "<<=", ">>=", ">>>=", "&&=", "||=", "??="]);
const DECL = new Set(["var", "let", "const"]);

class Parser {
  private i = 0;
  /** `await` is an operator only at the top level of a script and directly inside an async function. */
  constructor(private toks: Tok[], private awaitOk: boolean, private src: string) {}

  private get tok(): Tok { return this.toks[this.i]; }
  private peek(n = 1): Tok { return this.toks[Math.min(this.i + n, this.toks.length - 1)]; }
  private is(v: string, tok: Tok = this.tok): boolean { return (tok.t === "p" || tok.t === "id") && tok.v === v; }
  private eat(v: string): boolean { if (this.is(v)) { this.i++; return true; } return false; }
  private fail(msg: string, tok: Tok = this.tok): never { throw new SyntaxErr(msg, tok.p); }
  private expect(v: string): Tok {
    if (!this.is(v)) this.fail(`Expected "${v}" but found ${this.describe(this.tok)}`);
    return this.toks[this.i++];
  }
  private describe(t: Tok): string { return t.t === "eof" ? "end of input" : t.t === "p" || t.t === "id" ? `"${t.v}"` : t.t; }
  private ident(): { name: string; p: number } {
    const t = this.tok;
    if (t.t !== "id") this.fail(`Expected a name but found ${this.describe(t)}`);
    this.i++;
    return { name: t.v, p: t.p };
  }
  private semi(): void {
    if (this.eat(";") || this.is("}") || this.tok.t === "eof" || this.tok.nl) return;
    this.fail(`Unexpected ${this.describe(this.tok)}`);
  }

  program(): Stmt[] {
    const out: Stmt[] = [];
    while (this.tok.t !== "eof") out.push(this.statement());
    return out;
  }

  // --- statements ---------------------------------------------------------------------------------------------------
  private block(): Stmt[] {
    this.expect("{");
    const out: Stmt[] = [];
    while (!this.is("}")) { if (this.tok.t === "eof") this.fail("Missing }"); out.push(this.statement()); }
    this.i++;
    return out;
  }

  private statement(): Stmt {
    const t = this.tok;
    if (t.t === "p") {
      if (t.v === "{") return { type: "Block", body: this.block() };
      if (t.v === ";") { this.i++; return { type: "Empty" }; }
    }
    if (t.t === "id") {
      switch (t.v) {
        case "var": case "const": return this.varStmt();
        case "let": if (this.peek().t === "id" || this.is("[", this.peek()) || this.is("{", this.peek())) return this.varStmt(); break;
        case "function": return { type: "FnDecl", fn: this.fn(false) };
        case "async": if (this.is("function", this.peek())) return { type: "FnDecl", fn: this.fn(true) }; break;
        case "return": {
          this.i++;
          const arg = this.tok.nl || this.is(";") || this.is("}") || this.tok.t === "eof" ? null : this.expression();
          this.semi();
          return { type: "Return", arg };
        }
        case "if": {
          this.i++; this.expect("(");
          const test = this.expression(); this.expect(")");
          const yes = this.statement();
          return { type: "If", test, yes, no: this.eat("else") ? this.statement() : null };
        }
        case "for": return this.forStmt();
        case "while": { this.i++; this.expect("("); const test = this.expression(); this.expect(")"); return { type: "While", test, body: this.statement() }; }
        case "do": {
          this.i++;
          const body = this.statement();
          this.expect("while"); this.expect("(");
          const test = this.expression(); this.expect(")"); this.eat(";");
          return { type: "DoWhile", test, body };
        }
        case "break": this.i++; this.semi(); return { type: "Break" };
        case "continue": this.i++; this.semi(); return { type: "Continue" };
        case "throw": { this.i++; const arg = this.expression(); this.semi(); return { type: "Throw", arg, p: t.p }; }
        case "try": return this.tryStmt();
        case "switch": return this.switchStmt();
        case "class": this.fail("Classes are not part of MoldScript: use functions and objects");
      }
    }
    const expr = this.expression();
    this.semi();
    return { type: "Expr", expr };
  }

  private varStmt(): Stmt {
    const kind = (this.tok as { v: string }).v as "var" | "let" | "const";
    this.i++;
    const decls: { target: Pattern; init: Expr | null }[] = [];
    do {
      const target = this.pattern();
      decls.push({ target, init: this.eat("=") ? this.assign() : null });
    } while (this.eat(","));
    this.semi();
    return { type: "Var", kind, decls };
  }

  private forStmt(): Stmt {
    this.i++; this.expect("(");
    let init: Stmt | null = null;
    if (this.tok.t === "id" && DECL.has(this.tok.v)) {
      const kind = this.tok.v as "var" | "let" | "const";
      const save = this.i;
      this.i++;
      const target = this.pattern();
      if (this.is("of") || this.is("in")) {
        const of = this.is("of");
        this.i++;
        const iter = of ? this.assign() : this.expression();
        this.expect(")");
        return { type: "ForOf", kind, target, iter, body: this.statement(), of };
      }
      this.i = save;
      init = this.varStmtNoSemi();
    } else if (!this.is(";")) {
      init = { type: "Expr", expr: this.expression(true) };
    }
    this.expect(";");
    const test = this.is(";") ? null : this.expression();
    this.expect(";");
    const update = this.is(")") ? null : this.expression();
    this.expect(")");
    return { type: "For", init, test, update, body: this.statement() };
  }

  private varStmtNoSemi(): Stmt {
    const kind = (this.tok as { v: string }).v as "var" | "let" | "const";
    this.i++;
    const decls: { target: Pattern; init: Expr | null }[] = [];
    do {
      const target = this.pattern();
      decls.push({ target, init: this.eat("=") ? this.assign(true) : null });
    } while (this.eat(","));
    return { type: "Var", kind, decls };
  }

  private tryStmt(): Stmt {
    this.i++;
    const block = this.block();
    let param: Pattern | null = null; let handler: Stmt[] | null = null; let finalizer: Stmt[] | null = null;
    if (this.eat("catch")) {
      if (this.eat("(")) { param = this.pattern(); this.expect(")"); }
      handler = this.block();
    }
    if (this.eat("finally")) finalizer = this.block();
    if (!handler && !finalizer) this.fail("try needs catch or finally");
    return { type: "Try", block, param, handler, finalizer };
  }

  private switchStmt(): Stmt {
    this.i++; this.expect("(");
    const disc = this.expression(); this.expect(")"); this.expect("{");
    const cases: { test: Expr | null; body: Stmt[] }[] = [];
    while (!this.eat("}")) {
      let test: Expr | null = null;
      if (this.eat("case")) test = this.expression(); else this.expect("default");
      this.expect(":");
      const body: Stmt[] = [];
      while (!this.is("case") && !this.is("default") && !this.is("}")) body.push(this.statement());
      cases.push({ test, body });
    }
    return { type: "Switch", disc, cases };
  }

  // --- patterns -----------------------------------------------------------------------------------------------------
  private pattern(): Pattern {
    const target = this.bindingTarget();
    return this.eat("=") ? { type: "Default", target, value: this.assign() } : target;
  }

  private bindingTarget(): Pattern {
    if (this.eat("[")) {
      const elems: (Pattern | null)[] = []; let rest: Pattern | undefined;
      while (!this.eat("]")) {
        if (this.is(",")) { this.i++; elems.push(null); continue; }
        if (this.eat("...")) { rest = this.bindingTarget(); this.expect("]"); break; }
        elems.push(this.pattern());
        if (!this.is("]")) this.expect(",");
      }
      return { type: "ArrPat", elems, rest };
    }
    if (this.eat("{")) {
      const props: { key: string | Expr; computed: boolean; value: Pattern }[] = []; let rest: Pattern | undefined;
      while (!this.eat("}")) {
        if (this.eat("...")) { rest = this.bindingTarget(); this.expect("}"); break; }
        const { key, computed, shorthandName } = this.propKey();
        let value: Pattern;
        if (this.eat(":")) value = this.pattern();
        else if (shorthandName) {
          value = { type: "Id", name: shorthandName.name, p: shorthandName.p };
          if (this.eat("=")) value = { type: "Default", target: value, value: this.assign() };
        } else this.fail("Expected ':' in the pattern");
        props.push({ key, computed, value });
        if (!this.is("}")) this.expect(",");
      }
      return { type: "ObjPat", props, rest };
    }
    const { name, p } = this.ident();
    return { type: "Id", name, p };
  }

  private propKey(): { key: string | Expr; computed: boolean; shorthandName?: { name: string; p: number } } {
    const t = this.tok;
    if (this.eat("[")) { const key = this.assign(); this.expect("]"); return { key, computed: true }; }
    if (t.t === "str") { this.i++; return { key: t.v, computed: false }; }
    if (t.t === "num") { this.i++; return { key: String(t.v), computed: false }; }
    if (t.t === "id") { this.i++; return { key: t.v, computed: false, shorthandName: { name: t.v, p: t.p } }; }
    return this.fail(`Unexpected ${this.describe(t)} in an object`);
  }

  /** Reinterprets an already-parsed expression as an assignment target (`[a, b] = ...`, `({ a } = ...)`). */
  private toPattern(e: Expr | Pattern): Pattern {
    switch (e.type) {
      case "Id": case "ObjPat": case "ArrPat": case "Default": return e;
      case "Arr": {
        const last = e.elems[e.elems.length - 1];
        const rest = last && last.type === "Spread" ? this.toPattern(last.arg) : undefined;
        const elems = (rest ? e.elems.slice(0, -1) : e.elems).map((x) => (x ? this.toPattern(x) : null));
        return { type: "ArrPat", elems, rest };
      }
      case "Obj": {
        let rest: Pattern | undefined;
        const props: { key: string | Expr; computed: boolean; value: Pattern }[] = [];
        for (const p of e.props) {
          if (p.kind === "spread") rest = this.toPattern(p.value);
          else props.push({ key: p.key, computed: p.computed, value: this.toPattern(p.value) });
        }
        return { type: "ObjPat", props, rest };
      }
      case "Assign": if (e.op === "=") return { type: "Default", target: this.toPattern(e.target), value: e.value }; break;
    }
    return this.fail("Invalid assignment target");
  }

  // --- expressions --------------------------------------------------------------------------------------------------
  expression(noIn = false): Expr {
    const first = this.assign(noIn);
    if (!this.is(",")) return first;
    const exprs = [first];
    while (this.eat(",")) exprs.push(this.assign(noIn));
    return { type: "Seq", exprs };
  }

  private isArrowAhead(): boolean {
    const t = this.tok;
    if (t.t === "id") return this.is("=>", this.peek());
    if (!this.is("(")) return false;
    let depth = 0;
    for (let j = this.i; j < this.toks.length; j++) {
      const k = this.toks[j];
      if (k.t === "p" && (k.v === "(" || k.v === "[" || k.v === "{")) depth++;
      else if (k.t === "p" && (k.v === ")" || k.v === "]" || k.v === "}") && --depth === 0) return this.is("=>", this.toks[j + 1]);
    }
    return false;
  }

  private assign(noIn = false): Expr {
    const t = this.tok;
    if (t.t === "id" && t.v === "async" && !this.peek().nl && (this.is("function", this.peek()) || (this.peek().t === "id" && this.is("=>", this.peek(2))) || (this.is("(", this.peek()) && this.asyncArrowAhead()))) {
      this.i++;
      return this.is("function") ? this.fn(true, true) : this.arrow(true);
    }
    if (this.isArrowAhead()) return this.arrow(false);
    const left = this.conditional(noIn);
    const op = this.tok;
    if (op.t === "p" && ASSIGN_OPS.has(op.v)) {
      this.i++;
      const target = op.v === "=" && (left.type === "Arr" || left.type === "Obj") ? this.toPattern(left) : left;
      if (target.type !== "Id" && target.type !== "Member" && target.type !== "ArrPat" && target.type !== "ObjPat") this.fail("Invalid assignment target", op);
      return { type: "Assign", op: op.v, target, value: this.assign(noIn), p: op.p };
    }
    return left;
  }

  private asyncArrowAhead(): boolean {
    const save = this.i; this.i++;
    const r = this.isArrowAhead();
    this.i = save;
    return r;
  }

  private arrow(async: boolean): FnNode {
    const p = this.tok.p;
    const params: Pattern[] = []; let rest: Pattern | undefined;
    if (this.tok.t === "id") params.push({ type: "Id", ...this.ident() });
    else {
      this.expect("(");
      while (!this.eat(")")) {
        if (this.eat("...")) { rest = this.bindingTarget(); this.expect(")"); break; }
        params.push(this.pattern());
        if (!this.is(")")) this.expect(",");
      }
    }
    this.expect("=>");
    return this.fnBody({ name: "", params, rest, arrow: true, async, p });
  }

  private fnBody(h: { name: string; own?: true; params: Pattern[]; rest?: Pattern; arrow: boolean; async: boolean; p: number }): FnNode {
    const saved = this.awaitOk;
    this.awaitOk = h.async;
    const exprBody = !this.is("{");
    const body = exprBody ? this.assign() : this.block();
    this.awaitOk = saved;
    return { type: "Fn", ...h, body, exprBody, end: this.toks[this.i - 1].e, src: this.src };
  }

  private fn(async: boolean, expr = false): FnNode {
    const p = this.tok.p;
    if (async) this.i++;
    this.expect("function");
    const name = this.tok.t === "id" ? this.ident().name : "";
    if (!name && !expr) this.fail("A function declaration needs a name");
    this.expect("(");
    const params: Pattern[] = []; let rest: Pattern | undefined;
    while (!this.eat(")")) {
      if (this.eat("...")) { rest = this.bindingTarget(); this.expect(")"); break; }
      params.push(this.pattern());
      if (!this.is(")")) this.expect(",");
    }
    return this.fnBody({ name, ...(expr && name ? { own: true } : {}), params, rest, arrow: false, async, p });
  }

  private conditional(noIn: boolean): Expr {
    const test = this.binary(0, noIn);
    if (!this.eat("?")) return test;
    const yes = this.assign();
    this.expect(":");
    return { type: "Cond", test, yes, no: this.assign(noIn) };
  }

  private binary(min: number, noIn: boolean): Expr {
    let left = this.unary();
    for (;;) {
      const t = this.tok;
      if (t.t !== "p" && t.t !== "id") return left;
      const prec = BIN_PREC[t.v];
      if (prec === undefined || prec <= min || (noIn && t.v === "in") || (t.t === "id" && t.v !== "in" && t.v !== "instanceof")) return left;
      this.i++;
      const right = t.v === "**" ? this.binary(prec - 1, noIn) : this.binary(prec, noIn);
      left = t.v === "&&" || t.v === "||" || t.v === "??" ? { type: "Logic", op: t.v, l: left, r: right } : { type: "Bin", op: t.v, l: left, r: right, p: t.p };
    }
  }

  private unary(): Expr {
    const t = this.tok;
    if (t.t === "p" && (t.v === "!" || t.v === "-" || t.v === "+" || t.v === "~")) { this.i++; return { type: "Unary", op: t.v, arg: this.unary(), p: t.p }; }
    if (t.t === "p" && (t.v === "++" || t.v === "--")) { this.i++; return { type: "Update", op: t.v, prefix: true, arg: this.unary(), p: t.p }; }
    if (t.t === "id" && (t.v === "typeof" || t.v === "void" || t.v === "delete")) { this.i++; return { type: "Unary", op: t.v, arg: this.unary(), p: t.p }; }
    if (t.t === "id" && t.v === "await" && this.awaitOk) { this.i++; return { type: "Await", arg: this.unary(), p: t.p }; }
    return this.postfix();
  }

  private postfix(): Expr {
    const e = this.callChain();
    const t = this.tok;
    if (t.t === "p" && (t.v === "++" || t.v === "--") && !t.nl) { this.i++; return { type: "Update", op: t.v, prefix: false, arg: e, p: t.p }; }
    return e;
  }

  private args(): Expr[] {
    const out: Expr[] = [];
    while (!this.eat(")")) {
      out.push(this.eat("...") ? { type: "Spread", arg: this.assign() } : this.assign());
      if (!this.is(")")) this.expect(",");
    }
    return out;
  }

  private callChain(): Expr {
    let e: Expr;
    if (this.is("new")) {
      const p = this.tok.p; this.i++;
      let callee = this.primary();
      while (this.is(".") || this.is("[")) callee = this.memberStep(callee, false);
      e = { type: "New", callee, args: this.eat("(") ? this.args() : [], p };
    } else e = this.primary();
    let chained = false;
    for (;;) {
      const t = this.tok;
      if (t.t !== "p") break;
      if (t.v === "." || t.v === "[") e = this.memberStep(e, false);
      else if (t.v === "?.") {
        chained = true; this.i++;
        if (this.eat("(")) e = { type: "Call", callee: e, args: this.args(), optional: true, p: t.p };
        else if (this.eat("[")) { const prop = this.expression(); this.expect("]"); e = { type: "Member", obj: e, prop, computed: true, optional: true, p: t.p }; }
        else e = { type: "Member", obj: e, prop: this.ident().name, computed: false, optional: true, p: t.p };
      } else if (t.v === "(") { this.i++; e = { type: "Call", callee: e, args: this.args(), optional: false, p: t.p }; }
      else break;
    }
    return chained ? { type: "Chain", expr: e } : e;
  }

  private memberStep(obj: Expr, optional: boolean): Expr {
    const t = this.tok; this.i++;
    if (t.t === "p" && t.v === "[") { const prop = this.expression(); this.expect("]"); return { type: "Member", obj, prop, computed: true, optional, p: t.p }; }
    return { type: "Member", obj, prop: this.ident().name, computed: false, optional, p: t.p };
  }

  private primary(): Expr {
    const t = this.tok;
    switch (t.t) {
      case "num": case "str": this.i++; return { type: "Lit", value: t.v };
      case "re": this.i++; return { type: "Regex", source: t.v, flags: t.flags, p: t.p };
      case "tpl": {
        this.i++;
        const exprs = t.exprs.map((x) => new Parser(lex(x.src, x.p), this.awaitOk, this.src).wholeExpression());
        return { type: "Tpl", quasis: t.quasis, exprs };
      }
      case "id":
        switch (t.v) {
          case "true": this.i++; return { type: "Lit", value: true };
          case "false": this.i++; return { type: "Lit", value: false };
          case "null": this.i++; return { type: "Lit", value: null };
          case "this": this.i++; return { type: "This" };
          case "function": return this.fn(false, true);
        }
        this.i++;
        return { type: "Id", name: t.v, p: t.p };
      case "p":
        if (t.v === "(") { this.i++; const e = this.expression(); this.expect(")"); return e; }
        if (t.v === "[") return this.arrayLit();
        if (t.v === "{") return this.objectLit();
    }
    return this.fail(`Unexpected ${this.describe(t)}`);
  }

  wholeExpression(): Expr {
    const e = this.expression();
    if (this.tok.t !== "eof") this.fail(`Unexpected ${this.describe(this.tok)}`);
    return e;
  }

  private arrayLit(): Expr {
    this.i++;
    const elems: (Expr | null)[] = [];
    while (!this.eat("]")) {
      if (this.is(",")) { this.i++; elems.push(null); continue; }
      elems.push(this.eat("...") ? { type: "Spread", arg: this.assign() } : this.assign());
      if (!this.is("]")) this.expect(",");
    }
    return { type: "Arr", elems };
  }

  private objectLit(): Expr {
    this.i++;
    const props: Prop[] = [];
    while (!this.eat("}")) {
      if (this.eat("...")) props.push({ kind: "spread", value: this.assign() });
      else props.push(this.property());
      if (!this.is("}")) this.expect(",");
    }
    return { type: "Obj", props };
  }

  private property(): Prop {
    const start = this.tok;
    const isAsync = start.t === "id" && start.v === "async" && this.peek().t !== "p" && !this.is(":", this.peek());
    if (isAsync) this.i++;
    const { key, computed, shorthandName } = this.propKey();
    if (this.is("(")) {
      const keyName = typeof key === "string" ? key : "";
      this.expect("(");
      const params: Pattern[] = []; let rest: Pattern | undefined;
      while (!this.eat(")")) {
        if (this.eat("...")) { rest = this.bindingTarget(); this.expect(")"); break; }
        params.push(this.pattern());
        if (!this.is(")")) this.expect(",");
      }
      return { kind: "init", key, computed, value: this.fnBody({ name: keyName, params, rest, arrow: false, async: isAsync, p: start.p }) };
    }
    if (this.eat(":")) return { kind: "init", key, computed, value: this.assign() };
    if (!shorthandName) this.fail("Expected ':' after the property name");
    const id: Expr = { type: "Id", name: shorthandName.name, p: shorthandName.p };
    return { kind: "init", key, computed: false, value: this.is("=") ? (this.i++, { type: "Assign", op: "=", target: id, value: this.assign(), p: start.p }) : id };
  }
}

/** Parses a script. Top-level `await` is allowed (the playground is a REPL). */
export function parse(src: string): Stmt[] {
  return new Parser(lex(src), true, src).program();
}
