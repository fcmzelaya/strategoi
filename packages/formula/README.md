# @strategoi/formula

The formula engine. Same code in the browser and on the server.

- `SPEC.md` defines the language. Any engine, in any language, is correct when it passes `corpus/`.
- `corpus/` is the conformance suite. `gen_corpus.py` produced it by running finance-o-matic's real
  Python engine (Python 3.12 and 3.11).
- `pnpm test` replays it:
  - 4,185 expressions;
  - 600 decimal cases;
  - 1,291 concept-graph evaluations;
  - all on both Python versions.

```ts
import { evaluateExpression } from "@strategoi/formula";

evaluateExpression("hours * rate", { hours: 3, rate: 0.1 }, { mode: "spec-decimal" }); // "0.3"
```

Modes:
- `spec-decimal`: exact decimals, returned as a string. Use it for money.
- `spec-float`: plain JavaScript numbers.
- `python`: reproduces finance-o-matic's engine, quirks included. It's kept for parity testing.

Moved here from the portfolio's `spikes/formula-ts`. The spike's README explains why the engine is in
TypeScript. Its benchmark is still there.

To regenerate the corpus, you need a finance-o-matic checkout:

```bash
python3.12 corpus/gen_corpus.py /path/to/finance-o-matic
python3.11 corpus/gen_corpus.py /path/to/finance-o-matic --suffix py311
```
