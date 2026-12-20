// Tokenizer for the formula language. The surface syntax is Python-expression-shaped (so every
// existing finance-o-matic formula keeps working), but the language is defined here, not by
// whichever host language happens to run it. See SPEC.md.
import { FormulaSyntaxError } from "./errors.js";

export type TokKind = "num" | "str" | "name" | "kw" | "op" | "eof";

export interface Token {
  kind: TokKind;
  text: string;
  pos: number;
  // num: "int" | "float" | "imag"; str: false when the literal isn't a plain string (b'', f'')
  numKind?: "int" | "float" | "imag";
  strValue?: string;
  plainString?: boolean;
}

// Python's hard keywords. Only `and or not if else True False` mean anything in a formula;
// the rest are reserved so they can never be names.
export const KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue",
  "def", "del", "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in",
  "is", "lambda", "nonlocal", "not", "or", "pass", "raise", "return", "try", "while", "with", "yield",
]);

// Longest first. Operators the language doesn't allow are still tokenized so the parser can
// reject them with a clear message (`x | 1`, `x @ y`, `x := 1`, ...).
const OPERATORS = [
  "**=", "//=", ">>=", "<<=", "...", "->", ":=",
  "**", "//", "==", "!=", "<=", ">=", "<<", ">>", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "@=",
  "+", "-", "*", "/", "%", "<", ">", "(", ")", "[", "]", "{", "}", ",", ":", ".", ";", "@", "=",
  "|", "&", "^", "~",
];

const ID_START = /[\p{L}\p{Nl}_]/u;
const ID_CONT = /[\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}_]/u;
// Keywords Python lets follow a number with no space ("1if x else 2", with a warning).
const NUMBER_FOLLOWERS = new Set(["and", "else", "for", "if", "in", "is", "not", "or"]);

const DIGITS = /^[0-9](?:_?[0-9])*/;
const RE_HEX = /^0[xX](?:_?[0-9a-fA-F])+/;
const RE_OCT = /^0[oO](?:_?[0-7])+/;
const RE_BIN = /^0[bB](?:_?[01])+/;

export function tokenize(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0;
  let depth = 0;
  let pendingNewline = false; // a top-level newline only ends the input
  const n = src.length;
  const fail = (msg: string, at = i): never => {
    throw new FormulaSyntaxError(`${msg} (at ${at})`);
  };
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "\t" || c === "\f" || c === "\r") { i++; continue; }
    if (c === "\\" && (src[i + 1] === "\n" || (src[i + 1] === "\r" && src[i + 2] === "\n"))) {
      i += src[i + 1] === "\n" ? 2 : 3;
      continue;
    }
    if (c === "#") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "\n") {
      if (depth === 0) pendingNewline = true;
      i++;
      continue;
    }
    if (pendingNewline) fail("unexpected content after a line break");
    const rest = src.slice(i);

    // numbers
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const start = i;
      let numKind: "int" | "float" | "imag" = "int";
      let m = RE_HEX.exec(rest) ?? RE_OCT.exec(rest) ?? RE_BIN.exec(rest);
      let text: string;
      if (m) {
        text = m[0];
      } else {
        const int = c === "." ? "" : (DIGITS.exec(rest)?.[0] ?? "");
        let j = int.length;
        if (rest[j] === ".") {
          numKind = "float";
          j++;
          const frac = DIGITS.exec(rest.slice(j));
          if (frac) j += frac[0].length;
          else if (rest[j] === "_") fail("invalid decimal literal");
        }
        if (/[eE]/.test(rest[j] ?? "")) {
          const exp = /^[eE][+-]?[0-9](?:_?[0-9])*/.exec(rest.slice(j));
          if (exp) { numKind = "float"; j += exp[0].length; }
          else if (!NUMBER_FOLLOWERS.has(wordAt(rest, j))) fail("invalid decimal literal");
        }
        text = rest.slice(0, j);
        if (numKind === "int" && /^0+[1-9]/.test(text.replace(/_/g, ""))) {
          fail("leading zeros in decimal integer literals are not permitted");
        }
      }
      i += text.length;
      if (src[i] === "_") fail("invalid decimal literal");
      if (src[i] === "j" || src[i] === "J") { numKind = "imag"; i++; }
      if (i < n && ID_CONT.test(src[i]) && !NUMBER_FOLLOWERS.has(wordAt(src, i))) fail("invalid decimal literal");
      toks.push({ kind: "num", text: src.slice(start, i), pos: start, numKind });
      continue;
    }

    // strings, with optional prefixes
    const sm = /^([rRuUbBfF]{0,2})(['"])/.exec(rest);
    if (sm && (sm[1] === "" || /^(r|u|b|f|br|rb|fr|rf)$/i.test(sm[1]))) {
      const start = i;
      const prefix = sm[1].toLowerCase();
      const quote = sm[2];
      i += sm[0].length;
      const triple = src.startsWith(quote.repeat(2), i);
      if (triple) i += 2;
      const close = triple ? quote.repeat(3) : quote;
      let value = "";
      for (;;) {
        if (i >= n) fail("unterminated string literal", start);
        if (src.startsWith(close, i)) { i += close.length; break; }
        const ch = src[i];
        if (!triple && ch === "\n") fail("unterminated string literal", start);
        if (ch === "\\" && !prefix.includes("r")) {
          const nx = src[i + 1];
          const esc: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\\": "\\", "'": "'", '"': '"', "\n": "" };
          value += nx in esc ? esc[nx] : "\\" + nx;
          i += 2;
          continue;
        }
        value += ch;
        i++;
      }
      // adjacent literals concatenate, as in Python ('a' 'b')
      const prev = toks[toks.length - 1];
      const plain = !prefix.includes("b") && !prefix.includes("f");
      if (prev && prev.kind === "str") {
        prev.strValue = (prev.strValue ?? "") + value;
        prev.plainString = prev.plainString && plain;
        prev.text = src.slice(prev.pos, i);
      } else {
        toks.push({ kind: "str", text: src.slice(start, i), pos: start, strValue: value, plainString: plain });
      }
      continue;
    }

    // names and keywords
    if (ID_START.test(c)) {
      const start = i;
      while (i < n && ID_CONT.test(src[i])) i++;
      const text = src.slice(start, i);
      toks.push({ kind: KEYWORDS.has(text) ? "kw" : "name", text, pos: start });
      continue;
    }

    // operators
    const op = OPERATORS.find((o) => src.startsWith(o, i));
    if (op) {
      if (op === "(" || op === "[" || op === "{") depth++;
      if (op === ")" || op === "]" || op === "}") {
        if (depth === 0) fail(`unmatched '${op}'`);
        depth--;
      }
      toks.push({ kind: "op", text: op, pos: i });
      i += op.length;
      continue;
    }
    fail(`invalid character ${JSON.stringify(c)}`);
  }
  if (depth > 0) fail("'(' was never closed");
  toks.push({ kind: "eof", text: "", pos: n });
  return toks;
}

function wordAt(s: string, j: number): string {
  const m = /^[A-Za-z_]+/.exec(s.slice(j));
  return m ? m[0] : "";
}
