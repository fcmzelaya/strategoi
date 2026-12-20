#!/usr/bin/env python3
"""Generates the golden corpus for the TypeScript formula spike by running finance-o-matic's
real Python engine (apps/api/app/services/formula/engine.py) on many formulas.

Usage:
  python spikes/formula-ts/corpus/gen_corpus.py <path to finance-o-matic> [--fuzz N] [--seed S]

The engine module is loaded straight from the repo. Its only app import is the SQLAlchemy
Concept model, used for the ConceptKind enum and type hints, so that module is stubbed with
the same enum. Everything else runs unmodified, so the expected values are the engine's.

Writes corpus/expressions.json and corpus/graphs.json next to this script.
"""
from __future__ import annotations

import argparse
import enum
import importlib.util
import json
import math
import random
import sys
import types
import uuid
from decimal import Decimal, getcontext
from pathlib import Path

HERE = Path(__file__).resolve().parent


# --------------------------------------------------------------------------- load the real engine

class ConceptKind(str, enum.Enum):  # same values as app/models/concept.py
    value = "value"
    formula = "formula"
    group = "group"
    aux = "aux"


class Concept:  # duck-typed stand-in for the SQLAlchemy model
    def __init__(self, **kw):
        self.__dict__.update(kw)


def load_engine(finance_root: Path):
    for name in ("app", "app.models"):
        sys.modules.setdefault(name, types.ModuleType(name))
    concept_mod = types.ModuleType("app.models.concept")
    concept_mod.ConceptKind, concept_mod.Concept = ConceptKind, Concept
    sys.modules["app.models.concept"] = concept_mod
    path = finance_root / "apps/api/app/services/formula/engine.py"
    spec = importlib.util.spec_from_file_location("finance_formula_engine", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod, path


# --------------------------------------------------------------------------- encoding

def enc_num(v):
    if isinstance(v, bool):
        return v
    if isinstance(v, float):
        if math.isnan(v):
            return "nan"
        if math.isinf(v):
            return "inf" if v > 0 else "-inf"
    return v


def run_expr(E, expr, variables, hist=None):
    """Mirror of what the engine's callers do: parse, extract refs/hist specs, evaluate."""
    case = {"expr": expr, "vars": {k: enc_num(v) for k, v in variables.items()}}
    if hist:
        case["hist"] = {k: enc_num(v) for k, v in hist.items()}
    try:
        E.parse_formula.cache_clear()
        E.parse_formula(expr)
    except E.FormulaSyntaxError as exc:
        case["expect"] = {"error": "syntax", "message": str(exc)}
        return case
    except Exception as exc:  # e.g. RecursionError, ValueError from the tokenizer
        case["expect"] = {"error": "syntax", "message": f"{type(exc).__name__}: {exc}"}
        return case
    case["refs"] = sorted(E.extract_reference_names(expr))
    case["hist_specs"] = [[s.func_name, s.concept_name, s.period, s.unit, list(s.process_names)]
                          for s in E.extract_hist_specs(expr)]
    try:
        value = E._evaluate_expression(expr, dict(variables), hist_resolved=hist)
        case["expect"] = {"value": enc_num(value)}
    except E.FormulaEvaluationError as exc:
        case["expect"] = {"error": "eval", "message": str(exc)}
    except Exception as exc:  # anything the engine lets escape (OverflowError, ...)
        case["expect"] = {"error": "eval", "escaped": type(exc).__name__, "message": str(exc)}
    return case


# --------------------------------------------------------------------------- hand-written cases

HANDWRITTEN = [
    # precedence and associativity
    "2 + 3 * 4", "(2 + 3) * 4", "2 ** 3 ** 2", "-2 ** 2", "(-2) ** 2", "2 ** -1", "-x ** 2",
    "10 - 4 - 3", "100 / 10 / 5", "2 * 3 % 4", "not 0 + 1", "not x == 3", "1 + 2 if x else 3 + 4",
    # python numeric semantics
    "7 // 2", "-7 // 2", "7 // -2", "7.5 // 2", "-7.5 // 2", "7 % 3", "-7 % 3", "7 % -3", "-7.5 % 2",
    "5.5 % -2", "0 % 5", "1 / 0", "1 // 0", "1 % 0", "0.0 / 0", "0 ** -1", "0.0 ** -1", "(-8) ** (1 / 3)",
    "(-8) ** 2", "2 ** 0.5", "10 ** 300 * 10.0 ** 10", "10.0 ** 400", "1e308 * 10", "1e308 * 10 - 1e308 * 10",
    "0.1 + 0.2", "1_000 + 0.5", "0x10 + 0o7 + 0b11", "1e3", ".5 + 5.", "1E-2",
    # booleans and truthiness
    "True + True", "True * 3", "x > 3", "if(x > 3, True, 0)", "if(x > 3, 1, 2) + True",
    "(x > 3) + (x < 10)", "True == 1", "not x", "not not x",
    # and / or return operands
    "0 or 5", "3 or 5", "0 and 5", "3 and 5", "x and y or 7", "(x or y) * 2",
    "1e308 * 10 - 1e308 * 10 or 4",
    # chained comparisons
    "1 < x < 10", "1 < x < 2", "x == x == x", "1 < 2 > 1", "3 >= x <= 9", "1 != 2 != 1",
    # conditional expression and the if() normalization
    "1 if x > 3 else 2", "1 if x > 30 else 2", "x if x else 9", "1 if (x > 3) else 2",
    "if(x > 3, 1, 2)", "if (x > 3, 1, 2)", "if_(x > 3, 1, 2)", "if(1, 2)", "if(1, 2, 3, 4)",
    "if(x > 100, 1 / 0, 7)", "if(0, 1 / 0, 7)",
    # functions
    "sum()", "sum(1, 2, 3)", "sum(x)", "min(3, 1, 2)", "min()", "max()", "max(x, y, -4)",
    "case(1, 100, 0, 200, 999)", "case(0, 100, 0, 200, 999)", "case(x > 10, 1, x > 5, 2, 3)",
    "case(1, 2, 3, 4)", "case(1, 2)", "case()", "case(0, 1 / 0, 5)",
    "bracket(5, 0, 10, 0.1, 10, 20, 0.2, 0.3)", "bracket(10, 0, 10, 0.1, 10, 20, 0.2, 0.3)",
    "bracket(25, 0, 10, 0.1, 10, 20, 0.2, 0.3)", "bracket(5, 0)", "bracket(5, 0, 10, 0)",
    "sum(True, True)", "min(True, 0.5)", "max(x > 3, 0.5)", "sum", "sum + 1", "if_",
    # references and prop_ variables
    "income - rent", "prop_rate * x", "missing + 1", "x + prop_missing",
    # hist_* calls
    "hist_sum('savings', 3, 'month')", "hist_sum('savings', 12, 'month', 'monthly')",
    "hist_count(\"savings\", 6, 'month') + 1", "hist_max('savings', 2.0, 'year') * 2",
    "hist_min('savings', True, 'week')", "hist_sum('savings', 3, 'decade')", "hist_sum('savings', 3)",
    "hist_sum(savings, 3, 'month')", "hist_sum('savings', x, 'month')", "hist_sum('savings', 3, 'month', 4)",
    "hist_sum('savings', -3, 'month')", "hist_sum('if(', 1, 'day')",
    # things the validator must reject
    "__import__('os').system('echo x')", "x.y", "x[0]", "(1, 2)", "[1]", "{1: 2}", "lambda: 1", "'text'",
    "None", "...", "1j", "x(1)", "foo(1)", "sum(*x)", "sum(x=1)", "x | 1", "x & 1", "x ^ 1", "~x",
    "x << 1", "x >> 1", "x @ y", "x in y", "x is y", "x not in y", "x := 1", "f'{x}'", "b'x'",
    "salary *** 2", "1 +", "", "   ", "(1", "1)", "1 2", "x = 1", "a if b", "if x > 3 else 2",
    "class", "for", "1 # trailing comment", "(1 +\n 2)", "\tx + 1  ", "ünicode + 1", "_x + 1",
    "match + case", "type + 1", "print(1)", "eval('1')", "True()", "not", "--x", "+-+x", "- - 3",
]

SEED_FORMULAS = [  # from finance-o-matic's init.py and tests
    "hourly_rate * hours_per_day * working_days", "expenses * 12", "salary * 12", "hours * days * rate",
    "salary - expenses", "income - rent", "a + b", "max(income - expenses - tax, reserves)",
    "if(income > 4500, 500, 0)", "sum(income, max(expenses, reserves)) - if(tax > 0, tax, 0)",
    "balance * prop_rate", "principal * prop_interest_rate", "case(x > 10, 1, x > 5, 2, 3)",
    "bracket(income, 0, 50000, 0.2, 50000, 100000, 0.3, 0.4)",
]

DEFAULT_VARS = {"x": 8.0, "y": 0.0, "a": 3.0, "b": -2.5, "income": 5000.0, "rent": 1200.0,
                "expenses": 3200.0, "reserves": 400.0, "tax": 500.0, "salary": 4000.0, "balance": 1000.0,
                "principal": 20000.0, "hourly_rate": 25.0, "hours_per_day": 8.0, "working_days": 21.0,
                "hours": 160.0, "days": 20.0, "rate": 30.0, "prop_rate": 0.05, "prop_interest_rate": 0.12,
                "savings": 10.0, "match": 1.0, "case_": 2.0, "type": 4.0}


# --------------------------------------------------------------------------- fuzzing

VAR_NAMES = ["a", "b", "x", "y", "income", "rent"]
LITERALS = ["0", "1", "2", "3", "7", "10", "0.5", "2.5", "0.1", "1e-3", "1_000", "12.75", "100", "True", "False"]


def gen(rng, depth):
    if depth <= 0 or rng.random() < 0.25:
        return rng.choice(VAR_NAMES) if rng.random() < 0.5 else rng.choice(LITERALS)
    r = rng.random()
    sub = lambda: maybe_paren(rng, gen(rng, depth - 1))
    if r < 0.40:
        op = rng.choice(["+", "-", "*", "/", "//", "%", "+", "-", "*"])
        return f"{sub()} {op} {sub()}"
    if r < 0.47:
        return f"{sub()} ** {rng.choice(['0', '1', '2', '3', '-1', '0.5', 'y', '(1 / 2)'])}"
    if r < 0.55:
        return f"{rng.choice(['-', '+', 'not ', '- '])}{sub()}"
    if r < 0.65:
        ops = rng.choice([["<"], [">"], ["=="], ["!="], ["<="], [">="], ["<", "<"], ["<=", "<"], ["==", "!="]])
        out = sub()
        for op in ops:
            out += f" {op} {sub()}"
        return out
    if r < 0.72:
        return f"{sub()} {rng.choice(['and', 'or'])} {sub()}"
    if r < 0.77:
        return f"{sub()} if {sub()} else {sub()}"
    if r < 0.84:
        return f"if({sub()}, {sub()}, {sub()})"
    if r < 0.90:
        fn = rng.choice(["sum", "min", "max"])
        return f"{fn}({', '.join(sub() for _ in range(rng.randint(1 if fn != 'sum' else 0, 4)))})"
    if r < 0.95:
        n = rng.randint(1, 3)
        return f"case({', '.join(sub() for _ in range(2 * n + 1))})"
    n = rng.randint(1, 2)
    return f"bracket({', '.join(sub() for _ in range(3 * n + 2))})"


def maybe_paren(rng, s):
    return f"({s})" if rng.random() < 0.45 else s


def fuzz_vars(rng):
    pick = lambda: rng.choice([0.0, 1.0, -1.0, 2.0, 3.5, -7.25, 10.0, 0.1, 1000.0, 1e-9])
    return {n: pick() for n in VAR_NAMES}


MUTATIONS = ["(", ")", ",", "**", "*", "..", "if", "else", "not", "'", "=", "[", ".", "@", "lambda"]


def mutate(rng, s):
    i = rng.randint(0, len(s))
    return s[:i] + rng.choice(MUTATIONS) + s[i:]


# --------------------------------------------------------------------------- decimal reference

def decimal_reference(expr, variables):
    """Python `decimal` (prec 28, ROUND_HALF_EVEN) on + - * / , comparisons and the six
    functions: the reference for the TS engine's decimal mode. Only used for expressions
    the generator builds from those operators."""
    import ast
    getcontext().prec = 28
    tree = ast.parse(expr.replace("if(", "if_("), mode="eval")

    def ev(n):
        if isinstance(n, ast.Expression):
            return ev(n.body)
        if isinstance(n, ast.Constant):
            return n.value if isinstance(n.value, bool) else Decimal(str(n.value))
        if isinstance(n, ast.Name):
            return Decimal(str(variables[n.id]))
        if isinstance(n, ast.UnaryOp):
            v = ev(n.operand)
            return -v if isinstance(n.op, ast.USub) else v
        if isinstance(n, ast.BinOp):
            l, r = ev(n.left), ev(n.right)
            return {ast.Add: lambda: l + r, ast.Sub: lambda: l - r, ast.Mult: lambda: l * r,
                    ast.Div: lambda: l / r}[type(n.op)]()
        if isinstance(n, ast.Compare):
            l = ev(n.left)
            for op, c in zip(n.ops, n.comparators):
                r = ev(c)
                ok = {ast.Lt: l < r, ast.Gt: l > r, ast.LtE: l <= r, ast.GtE: l >= r, ast.Eq: l == r,
                      ast.NotEq: l != r}[type(op)]
                if not ok:
                    return False
                l = r
            return True
        if isinstance(n, ast.Call):
            name = n.func.id
            args = [ev(a) for a in n.args]
            num = lambda v: Decimal(1 if v else 0) if isinstance(v, bool) else v
            if name == "sum":
                return sum((num(a) for a in args), Decimal(0))
            if name == "min":
                return num(min(args, key=num))
            if name == "max":
                return num(max(args, key=num))
            if name == "if_":
                return args[1] if args[0] else args[2]
            if name == "case":
                for i in range(0, len(args) - 1, 2):
                    if args[i]:
                        return num(args[i + 1])
                return num(args[-1])
            if name == "bracket":
                v = args[0]
                for i in range(1, len(args) - 1, 3):
                    if args[i] <= v < args[i + 1]:
                        return num(args[i + 2])
                return num(args[-1])
        raise ValueError(type(n).__name__)

    try:
        v = ev(tree)
    except (ZeroDivisionError, ArithmeticError) as exc:
        return {"error": "eval", "message": type(exc).__name__}
    if isinstance(v, bool):
        return {"error": "eval", "message": "boolean result"}
    return {"value": str(v)}


def gen_decimal(rng, depth):
    if depth <= 0 or rng.random() < 0.3:
        return rng.choice(["a", "b", "price", "qty", "0.1", "0.2", "0.3", "3", "10", "19.99", "0.07", "1.005", "100"])
    r = rng.random()
    sub = lambda: maybe_paren(rng, gen_decimal(rng, depth - 1))
    if r < 0.6:
        return f"{sub()} {rng.choice(['+', '-', '*', '/', '+', '*'])} {sub()}"
    if r < 0.7:
        return f"-{sub()}"
    if r < 0.8:
        return f"if({sub()} {rng.choice(['<', '>=', '=='])} {sub()}, {sub()}, {sub()})"
    if r < 0.9:
        return f"{rng.choice(['sum', 'min', 'max'])}({', '.join(sub() for _ in range(rng.randint(1, 4)))})"
    return f"case({sub()} > {sub()}, {sub()}, {sub()})"


# --------------------------------------------------------------------------- graphs

def gen_graph(rng, n, cyc=False):
    """A random concept DAG: values, formulas/aux referencing earlier concepts, groups."""
    currencies = ["USD", "EUR", "HNL"]
    concepts, specs = [], []
    for i in range(n):
        name = f"c{i}"
        cid = uuid.UUID(int=rng.getrandbits(128))
        kind = "value" if i < 3 or rng.random() < 0.3 else rng.choice(["formula", "formula", "aux", "group"])
        cur = rng.choice(currencies) if rng.random() < 0.4 else "USD"
        spec = {"id": str(cid), "name": name, "kind": kind, "currency_code": cur,
                "literal_value": None, "expression": None, "aggregate_op": None, "children": []}
        earlier = [c["name"] for c in specs]
        if kind == "value":
            spec["literal_value"] = rng.choice([0.0, 100.0, 2500.0, 37.5, -120.0, 0.1, 1234.56])
        elif kind in ("formula", "aux"):
            refs = rng.sample(earlier, k=min(len(earlier), rng.randint(1, 3)))
            ops = [rng.choice(["+", "-", "*", "/"]) for _ in refs[1:]]
            expr = refs[0]
            for op, r in zip(ops, refs[1:]):
                expr = f"{expr} {op} {r}" if op != "/" else f"{expr} / max({r}, 1)"
            if rng.random() < 0.3:
                expr = f"if({refs[0]} > 100, {expr}, 0)"
            if rng.random() < 0.2:
                expr = f"{expr} * prop_rate" if rng.random() < 0.5 else f"{expr} + hist_sum('{refs[0]}', 3, 'month')"
            spec["expression"] = expr
        else:
            spec["aggregate_op"] = rng.choice(["sum", "avg", "min", "max", "sum"])
            spec["children"] = [c["id"] for c in rng.sample(specs, k=min(len(specs), rng.randint(1, 3)))]
        specs.append(spec)
    if cyc and len(specs) > 4:
        f = [s for s in specs if s["kind"] in ("formula", "aux")]
        if f:
            f[0]["expression"] = f"{f[0]['expression']} + {specs[-1]['name']}"
            if specs[-1]["kind"] == "value":
                specs[-1].update(kind="formula", literal_value=None, expression=f"{f[0]['name']} + 1")
    if rng.random() < 0.1:
        specs[-1].update(kind="formula", literal_value=None, expression="nonexistent + 1", aggregate_op=None)
    return specs


def run_graph(E, specs, rng):
    by_id = {}
    for s in specs:
        by_id[s["id"]] = Concept(id=uuid.UUID(s["id"]), name=s["name"], kind=ConceptKind(s["kind"]),
                                 currency_code=s["currency_code"], literal_value=s["literal_value"],
                                 expression=s["expression"], aggregate_op=s["aggregate_op"])
    members = {uuid.UUID(s["id"]): [by_id[c] for c in s["children"]] for s in specs if s["kind"] == "group"}
    fx = rng.choice([{}, {"EUR": 0.9, "HNL": 24.7}, {"EUR": 0.92}])
    target = specs[-1]
    extra = {"prop_rate": 0.05}
    hist = {}
    if target["expression"]:
        try:
            for s in E.extract_hist_specs(target["expression"]):
                hist[E._hist_key(s)] = 42.0
        except Exception:
            pass
    results = {}
    for s in specs:
        cid = uuid.UUID(s["id"])
        try:
            v = E.evaluate_concept_by_id(cid, list(by_id.values()), group_members=members, fx_rates=fx,
                                         base_currency="USD", extra_vars=extra, hist_resolved=hist or None)
            results[s["id"]] = {"value": enc_num(v)}
        except E.FormulaCycleError as exc:
            results[s["id"]] = {"error": "cycle", "message": str(exc)}
        except E.FormulaEvaluationError as exc:
            results[s["id"]] = {"error": "eval", "message": str(exc)}
        except Exception as exc:
            results[s["id"]] = {"error": "eval", "escaped": type(exc).__name__, "message": str(exc)}
    return {"concepts": specs, "fx_rates": fx, "base_currency": "USD", "extra_vars": extra,
            "hist_resolved": hist, "results": results}


# --------------------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("finance_root", type=Path)
    ap.add_argument("--fuzz", type=int, default=4000)
    ap.add_argument("--seed", type=int, default=20261010)
    ap.add_argument("--suffix", default="", help='e.g. "py311" -> expressions.py311.json')
    args = ap.parse_args()
    E, path = load_engine(args.finance_root)
    rng = random.Random(args.seed)
    sys.setrecursionlimit(5000)

    cases = []
    for expr in HANDWRITTEN + SEED_FORMULAS:
        hist = None
        if "hist_" in expr:
            try:
                hist = {E._hist_key(s): 7.0 for s in E.extract_hist_specs(expr)}
            except Exception:
                hist = None
        c = run_expr(E, expr, DEFAULT_VARS, hist)
        c["source"] = "handwritten" if expr in HANDWRITTEN else "finance-o-matic"
        cases.append(c)
    for i in range(args.fuzz):
        expr = gen(rng, rng.randint(1, 5))
        if rng.random() < 0.08:
            expr = mutate(rng, expr)
        c = run_expr(E, expr, fuzz_vars(rng))
        c["source"] = "fuzz"
        cases.append(c)

    dec_cases = []
    for i in range(600):
        expr = gen_decimal(rng, rng.randint(1, 4))
        variables = {"a": rng.choice(["0.1", "2.50", "-3", "1000.01"]), "b": rng.choice(["0.2", "7", "0.333"]),
                     "price": "19.99", "qty": "3"}
        dec_cases.append({"expr": expr, "vars": variables, "expect": decimal_reference(expr, variables)})

    graphs = [run_graph(E, gen_graph(rng, rng.randint(4, 14), cyc=(i % 9 == 0)), rng) for i in range(150)]

    meta = {"engine": str(path.relative_to(args.finance_root)), "seed": args.seed,
            "python": sys.version.split()[0]}
    sfx = f".{args.suffix}" if args.suffix else ""
    (HERE / f"expressions{sfx}.json").write_text(json.dumps({"meta": meta, "cases": cases, "decimal_cases": dec_cases},
                                                      indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    (HERE / f"graphs{sfx}.json").write_text(json.dumps({"meta": meta, "graphs": graphs}, indent=1) + "\n", encoding="utf-8")
    by = {}
    for c in cases:
        k = next(iter(c["expect"]))
        by[k] = by.get(k, 0) + 1
    print(f"expressions: {len(cases)} ({by}), decimal: {len(dec_cases)}, graphs: {len(graphs)}")


if __name__ == "__main__":
    main()
