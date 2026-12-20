// Parser + validator. Grammar (precedence low → high), see SPEC.md:
//   expr     := or_test ['if' or_test 'else' expr]
//   or_test  := and_test ('or' and_test)*
//   and_test := not_test ('and' not_test)*
//   not_test := 'not' not_test | compare
//   compare  := arith (('<'|'>'|'=='|'!='|'<='|'>=') arith)*
//   arith    := term (('+'|'-') term)*
//   term     := factor (('*'|'/'|'//'|'%') factor)*
//   factor   := ('+'|'-') factor | power
//   power    := atom ['**' factor]
//   atom     := NUMBER | 'True' | 'False' | NAME | call | '(' expr ')'
//   call     := FUNCTION '(' [expr (',' expr)* [',']] ')'
// The validation rules match finance-o-matic's _FormulaValidator.
import { FormulaSyntaxError } from "./errors.js";
import { tokenize, type Token } from "./lexer.js";

export type Node =
  | { t: "num"; raw: string; numKind: "int" | "float" }
  | { t: "str"; value: string }
  | { t: "bool"; value: boolean }
  | { t: "name"; id: string }
  | { t: "unary"; op: "-" | "+" | "not"; operand: Node }
  | { t: "bin"; op: "+" | "-" | "*" | "/" | "//" | "%" | "**"; left: Node; right: Node }
  | { t: "boolop"; op: "and" | "or"; values: Node[] }
  | { t: "compare"; left: Node; ops: CmpOp[]; comparators: Node[] }
  | { t: "call"; func: string; args: Node[] }
  | { t: "ifexp"; test: Node; body: Node; orelse: Node };

export type CmpOp = "<" | ">" | "==" | "!=" | "<=" | ">=";
export type Mode = "python" | "spec";

export const FUNCTIONS = new Set(["sum", "min", "max", "if_", "case", "bracket", "hist_sum", "hist_min", "hist_max", "hist_count"]);
export const HIST_FUNCTIONS = new Set(["hist_sum", "hist_min", "hist_max", "hist_count"]);
export const HIST_UNITS = new Set(["day", "week", "month", "year"]);
const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const CMP_OPS = new Set(["<", ">", "==", "!=", "<=", ">="]);
const REJECTED_INFIX = new Set(["|", "&", "^", "<<", ">>", "@", "in", "is", ":=", "="]);

// python mode reproduces finance-o-matic's textual rewrite, quirks included:
//   _IF_CALL_RE.sub("if_(", expression.strip()), with \b as Python's Unicode-aware boundary.
const IF_CALL_RE = /(?<![\p{L}\p{N}_])if\s*\(/gu;
export function normalizePython(src: string): string {
  return src.replace(/^[\s\u0085]+|[\s\u0085]+$/gu, "").replace(IF_CALL_RE, "if_(");
}

export function parse(source: string, mode: Mode): Node {
  const src = mode === "python" ? normalizePython(source) : source.trim();
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const is = (text: string) => (peek().kind === "op" || peek().kind === "kw") && peek().text === text;
  const fail = (msg: string, tok: Token = peek()): never => {
    throw new FormulaSyntaxError(`Invalid formula syntax: ${msg}${tok.kind === "eof" ? " at end" : ` near '${tok.text}'`}`);
  };
  const expect = (text: string) => (is(text) ? next() : fail(`expected '${text}'`));

  function expr(): Node {
    const body = orTest();
    if (is("if")) {
      next();
      const test = orTest();
      if (!is("else")) fail("expected 'else'");
      next();
      return { t: "ifexp", test, body, orelse: expr() };
    }
    return body;
  }
  function orTest(): Node {
    const first = andTest();
    if (!is("or")) return first;
    const values = [first];
    while (is("or")) { next(); values.push(andTest()); }
    return { t: "boolop", op: "or", values };
  }
  function andTest(): Node {
    const first = notTest();
    if (!is("and")) return first;
    const values = [first];
    while (is("and")) { next(); values.push(notTest()); }
    return { t: "boolop", op: "and", values };
  }
  function notTest(): Node {
    if (is("not")) { next(); return { t: "unary", op: "not", operand: notTest() }; }
    return compare();
  }
  function compare(): Node {
    const left = arith();
    const ops: CmpOp[] = [];
    const comparators: Node[] = [];
    for (;;) {
      const tk = peek();
      if (tk.kind === "op" && CMP_OPS.has(tk.text)) {
        next();
        ops.push(tk.text as CmpOp);
        comparators.push(arith());
      } else if ((tk.kind === "op" || tk.kind === "kw") && REJECTED_INFIX.has(tk.text)) {
        fail(`operator not allowed: ${tk.text}`);
      } else if (tk.kind === "kw" && tk.text === "not" && toks[p + 1]?.text === "in") {
        fail("operator not allowed: not in");
      } else break;
    }
    return ops.length ? { t: "compare", left, ops, comparators } : left;
  }
  function arith(): Node {
    let left = term();
    while (is("+") || is("-")) {
      const op = next().text as "+" | "-";
      left = { t: "bin", op, left, right: term() };
    }
    return left;
  }
  function term(): Node {
    let left = factor();
    for (;;) {
      if (is("*") || is("/") || is("//") || is("%")) {
        const op = next().text as "*" | "/" | "//" | "%";
        left = { t: "bin", op, left, right: factor() };
      } else if (is("@")) fail("operator not allowed: @");
      else return left;
    }
  }
  function factor(): Node {
    if (is("-") || is("+")) {
      const op = next().text as "-" | "+";
      return { t: "unary", op, operand: factor() };
    }
    if (is("~")) fail("unary operator not allowed: ~");
    return power();
  }
  function power(): Node {
    const base = atom();
    if (is("**")) { next(); return { t: "bin", op: "**", left: base, right: factor() }; }
    return base;
  }
  function atom(): Node {
    const tk = next();
    let node: Node;
    if (tk.kind === "num") {
      if (tk.numKind === "imag") fail("Only numeric and boolean literals are allowed", tk);
      node = { t: "num", raw: tk.text, numKind: tk.numKind as "int" | "float" };
    } else if (tk.kind === "str") {
      if (!tk.plainString) fail("Only numeric and boolean literals are allowed", tk);
      node = { t: "str", value: tk.strValue ?? "" };
    } else if (tk.kind === "kw" && (tk.text === "True" || tk.text === "False")) {
      node = { t: "bool", value: tk.text === "True" };
    } else if (tk.kind === "kw" && tk.text === "if" && mode === "spec" && is("(")) {
      node = call("if_", tk);
    } else if (tk.kind === "name") {
      node = is("(") ? call(tk.text, tk) : { t: "name", id: tk.text };
    } else if (tk.kind === "op" && tk.text === "(") {
      if (is(")")) fail("empty tuple is not allowed");
      const inner = expr();
      if (is(",")) fail("tuples are not allowed");
      if (is(":=")) fail("assignment expressions are not allowed");
      expect(")");
      node = inner;
    } else {
      return fail(tk.kind === "eof" ? "unexpected end of formula" : `unexpected '${tk.text}'`, tk);
    }
    if (is(".")) fail("attribute access is not allowed");
    if (is("[")) fail("subscripts are not allowed");
    if (is("(")) fail("Only direct function calls are allowed");
    return node;
  }
  function call(func: string, tk: Token): Node {
    expect("(");
    const args: Node[] = [];
    while (!is(")")) {
      if (is("*") || is("**")) fail("Unsupported syntax node: Starred");
      if (peek().kind === "name" && toks[p + 1]?.text === "=") fail("Keyword arguments are not allowed");
      args.push(expr());
      if (is("for")) fail("generator expressions are not allowed");
      if (!is(")")) expect(",");
    }
    next();
    if (!FUNCTIONS.has(func)) fail(`Function not allowed: ${func}`, tk);
    return { t: "call", func, args };
  }

  const root = expr();
  if (peek().kind !== "eof") fail(`unexpected '${peek().text}'`);
  validate(root, mode);
  return root;
}

// Mirrors _FormulaValidator: strings only as hist_* arguments, names must be ASCII
// identifiers, if_() takes exactly three arguments, hist_* arguments must be literals.
function validate(node: Node, mode: Mode): void {
  switch (node.t) {
    case "num": case "bool": return;
    case "str": throw new FormulaSyntaxError("Only numeric and boolean literals are allowed");
    case "name":
      if (FUNCTIONS.has(node.id)) {
        if (mode === "spec") throw new FormulaSyntaxError(`Function '${node.id}' must be called`);
        return;
      }
      if (!IDENTIFIER_RE.test(node.id)) throw new FormulaSyntaxError(`Invalid identifier: ${node.id}`);
      return;
    case "unary": return validate(node.operand, mode);
    case "bin": validate(node.left, mode); return validate(node.right, mode);
    case "boolop": node.values.forEach((v) => validate(v, mode)); return;
    case "compare": validate(node.left, mode); node.comparators.forEach((v) => validate(v, mode)); return;
    case "ifexp": validate(node.test, mode); validate(node.body, mode); return validate(node.orelse, mode);
    case "call":
      if (node.func === "if_" && node.args.length !== 3) throw new FormulaSyntaxError("if() requires exactly three arguments");
      if (HIST_FUNCTIONS.has(node.func)) return validateHist(node);
      node.args.forEach((a) => validate(a, mode));
  }
}

function validateHist(node: Extract<Node, { t: "call" }>): void {
  const name = node.func;
  const a = node.args;
  if (a.length < 3) throw new FormulaSyntaxError(`${name}() requires at least 3 args: concept_name, period, unit`);
  if (a[0].t !== "str") throw new FormulaSyntaxError(`${name}() first arg (concept name) must be a string literal`);
  if (a[1].t !== "num" && a[1].t !== "bool") throw new FormulaSyntaxError(`${name}() second arg (period) must be a numeric literal`);
  if (a[2].t !== "str") throw new FormulaSyntaxError(`${name}() third arg (unit) must be a string literal`);
  if (!HIST_UNITS.has(a[2].value)) throw new FormulaSyntaxError(`${name}() unit must be one of day, month, week, year`);
  for (const extra of a.slice(3)) {
    if (extra.t !== "str") throw new FormulaSyntaxError(`${name}() process filter args must be string literals`);
  }
}

// ---- reference and hist-spec extraction (same traversal order as Python's ast visitors)

export function referenceNames(node: Node, out = new Set<string>()): Set<string> {
  switch (node.t) {
    case "name":
      if (!FUNCTIONS.has(node.id) && !node.id.startsWith("prop_")) out.add(node.id);
      break;
    case "unary": referenceNames(node.operand, out); break;
    case "bin": referenceNames(node.left, out); referenceNames(node.right, out); break;
    case "boolop": node.values.forEach((v) => referenceNames(v, out)); break;
    case "compare": referenceNames(node.left, out); node.comparators.forEach((v) => referenceNames(v, out)); break;
    case "ifexp": referenceNames(node.test, out); referenceNames(node.body, out); referenceNames(node.orelse, out); break;
    case "call": if (!HIST_FUNCTIONS.has(node.func)) node.args.forEach((a) => referenceNames(a, out)); break;
  }
  return out;
}

export interface HistSpec { func: string; concept: string; period: number; unit: string; processes: string[] }

export function histSpecs(node: Node, out: HistSpec[] = []): HistSpec[] {
  switch (node.t) {
    case "unary": histSpecs(node.operand, out); break;
    case "bin": histSpecs(node.left, out); histSpecs(node.right, out); break;
    case "boolop": node.values.forEach((v) => histSpecs(v, out)); break;
    case "compare": histSpecs(node.left, out); node.comparators.forEach((v) => histSpecs(v, out)); break;
    // Python's IfExp fields are (test, body, orelse): visited in that order, not source order
    case "ifexp": histSpecs(node.test, out); histSpecs(node.body, out); histSpecs(node.orelse, out); break;
    case "call":
      if (HIST_FUNCTIONS.has(node.func)) out.push(histSpecOf(node));
      else node.args.forEach((a) => histSpecs(a, out));
  }
  return out;
}

export function histSpecOf(node: Extract<Node, { t: "call" }>): HistSpec {
  const [c, per, unit, ...procs] = node.args as any[];
  const period = per.t === "bool" ? (per.value ? 1 : 0) : Math.trunc(Number(per.raw.replace(/_/g, "")));
  return { func: node.func, concept: c.value, period, unit: unit.value, processes: procs.map((x: any) => x.value) };
}

export function histKey(s: HistSpec): string {
  const proc = s.processes.length ? "_" + s.processes.join("_") : "";
  return `__hist_${s.func}_${s.concept}_${s.period}_${s.unit}${proc}__`;
}
