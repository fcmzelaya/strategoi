# Formula language: spec draft

_Status: draft from the TypeScript spike, 2026-10-10. The grammar and semantics below are what the
TS engine implements in `spec-float` and `spec-decimal` mode. `python` mode reproduces
finance-o-matic's current engine exactly, quirks included, and is kept for parity testing._

The point of the spec is that the formula language belongs to the portfolio, not to the language
that runs it. Today the formula language is "a Python expression that passes an allow-list",
evaluated with `compile()` + `eval()`. That ties the syntax to Python, and its quirks come from
Python's grammar rather than from a decision anyone made. Any engine, in any language, is correct
when it passes `corpus/`.

## Grammar

Python-expression-shaped, so every formula in use today keeps working.

```
expr     := or_test ['if' or_test 'else' expr]          conditional: a if cond else b
or_test  := and_test ('or' and_test)*
and_test := not_test ('and' not_test)*
not_test := 'not' not_test | compare
compare  := arith (('<'|'>'|'=='|'!='|'<='|'>=') arith)*   chains: 1 < x < 10
arith    := term (('+'|'-') term)*
term     := factor (('*'|'/'|'//'|'%') factor)*
factor   := ('+'|'-') factor | power
power    := atom ['**' factor]                            right-assoc; -2 ** 2 == -4
atom     := NUMBER | 'True' | 'False' | NAME | call | '(' expr ')'
call     := FUNC '(' [expr (',' expr)* [',']] ')'
FUNC     := sum | min | max | if | if_ | case | bracket | hist_sum | hist_min | hist_max | hist_count
NAME     := [A-Za-z_][A-Za-z0-9_]*      (not a keyword, not a FUNC)
NUMBER   := 12 | 1_000 | 0.5 | .5 | 5. | 1e-3 | 0x1F | 0o17 | 0b101
```

- `#` starts a comment. Newlines are allowed inside parentheses.
- Strings ('…' or "…") are allowed **only** as `hist_*` arguments.
- Rejected: attributes, subscripts, tuples, lists, dicts, lambdas, keyword or starred arguments,
  `| & ^ ~ << >> @ in is :=`, `None`, complex literals, bytes and f-strings, and any other name in
  call position.
- `if` is a function when it comes first and is followed by `(`: `if(c, a, b)` and `if (c, a, b)`
  are both calls. After an expression it's the conditional: `a if (c) else b`.

## Values and operators

- **Numbers** are IEEE doubles (`spec-float`) or 28-digit decimals with round-half-even
  (`spec-decimal`, the same defaults as Python's `decimal`). There are no separate integers and no
  complex numbers.
- **Booleans** count as 0/1 in arithmetic (`True + True == 2`). A formula whose final result is a
  boolean is an error.
- `/` by zero is an error. `//` rounds toward −∞ and `%` takes the sign of the divisor
  (`-7 // 2 == -4`, `-7 % 3 == 2`), using CPython's float algorithms.
- `**`:
  - `0 ** negative` is an error;
  - a negative base with a fractional exponent is an error (Python returns a complex number);
  - overflow is an error.
- `and` / `or` return the deciding operand (`0 or 5 == 5`). `not` returns a boolean.
- **Truthiness:** 0 and `False` are false. Everything else is true, including NaN, as in Python.
- **Final result:** must be a finite number. `inf` and `nan` are errors.

## Functions

| Function | Meaning | Evaluates |
|---|---|---|
| `sum(a, …)` | total; `sum()` is 0 | all arguments; floats use Neumaier compensation (= Python 3.12+) |
| `min(a, …)`, `max(a, …)` | smallest / largest; error with no arguments | all arguments |
| `if(c, a, b)` | `a` if `c` is truthy, else `b`; exactly 3 arguments | `c`, then **only** the chosen branch |
| `case(c1, v1, …, default)` | first `v` whose `c` is truthy; odd count ≥ 3 | conditions in order, **only** the chosen value |
| `bracket(x, lo, hi, out, …, default)` | `out` of the first band with `lo <= x < hi` | **only** what it needs |
| `hist_sum/min/max/count('concept', period, 'day'\|'week'\|'month'\|'year', 'process'…)` | resolved before evaluation, by `histKey` | arguments must be literals |

`hist_*` keys are `__hist_<func>_<concept>_<int(period)>_<unit>[_<process>…]__`. When a caller passes
resolved values, a missing key counts as 0. When it passes none, any `hist_*` call is an error.

Names starting with `prop_` are per-entity extras: they're not concept references and aren't part
of the dependency graph.

## Concept graphs

As `evaluate_concept_by_id`:
- value, formula, aux and group concepts;
- a dependency graph from the formulas' references;
- cycle detection before evaluation;
- currency conversion through the base currency;
- group `sum` / `avg` / `min` / `max`;
- `prop_*` and `hist_*` values apply to the target concept only.

The spec adds `evaluateConcepts(targets, …)`: one graph, one cycle check and one memo for a whole
snapshot, with identical values (see `bench/RESULTS.md`).

## Differences from finance-o-matic's engine today

Measured on the 4,185-case corpus (`npm test`, section 2):

| Today (Python) | Spec | Cases | Why |
|---|---|---|---|
| `a if (c) else b` is a **syntax error**: the `if(` → `if_(` regex rewrites the conditional | works | 421 | the regex is a workaround for `if` being a Python keyword |
| `if(x > 0, 1/x, 0)` with `x = 0` **fails**: `if`, `case` and `bracket` evaluate every argument | 0 | 32 | a guard that doesn't guard is a bug for ratios and divisions |
| the regex also rewrites inside strings: `hist_sum('if(', …)` looks up concept `if_(` | `if(` | 1 | same regex |
| bare `sum`, `case` … are values and fail at run time (`match + case`) | syntax error | 4 | fail early, with a clear message |
| `inf` / `nan` results are accepted | error | 4 | a snapshot entry should never be `inf` |
| `(-8) ** 0.5` is a complex number that can survive truthiness (`… and 3` → 3) | error | 3 | no complex numbers in money formulas |
| floats only: `0.1 + 0.2 - 0.3` = 5.55e-17 | `spec-decimal`: 0 | — | exact decimal arithmetic for money |
| integers are unbounded (`10 ** 400` is exact) | doubles | — | not used by real formulas |
