// Same hierarchy as finance-o-matic's engine: syntax and cycle errors are evaluation errors.
export class FormulaEvaluationError extends Error {
  override name = "FormulaEvaluationError";
}

export class FormulaSyntaxError extends FormulaEvaluationError {
  override name = "FormulaSyntaxError";
}

export class FormulaCycleError extends FormulaEvaluationError {
  override name = "FormulaCycleError";
  constructor(public cycle: string[]) {
    super(`Cyclic dependency detected: ${cycle.join(" -> ")}`);
  }
}
