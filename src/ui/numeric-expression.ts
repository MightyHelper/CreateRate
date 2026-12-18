import Decimal from "decimal.js";

const ExpressionDecimal = Decimal.clone({ precision: 40 });

export function evaluateNumericExpression(source: string): number {
  const number = /(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy;
  const whitespace = /\s*/y;
  let index = 0;

  function peek(): string | undefined {
    whitespace.lastIndex = index;
    whitespace.exec(source);
    index = whitespace.lastIndex;
    return source[index];
  }

  function invalid(): never { throw new Error("Enter a valid number or arithmetic expression"); }

  function finite(value: Decimal): Decimal {
    if (!Number.isFinite(value.toNumber())) throw new Error("Values must be finite and non-negative");
    return value;
  }

  function operand(depth: number): Decimal {
    let sign = 1;
    let token = peek();
    while (token === "+" || token === "-") {
      if (token === "-") sign *= -1;
      index++;
      token = peek();
    }
    if (token === "(") {
      if (depth >= 128) invalid();
      index++;
      const value = sum(depth + 1);
      if (peek() !== ")") invalid();
      index++;
      return sign < 0 ? value.negated() : value;
    }
    number.lastIndex = index;
    const match = number.exec(source);
    if (!match) return invalid();
    index = number.lastIndex;
    return finite(new ExpressionDecimal(sign < 0 ? `-${match[0]}` : match[0]));
  }

  function product(depth: number): Decimal {
    let value = operand(depth);
    for (let operator = peek(); operator === "*" || operator === "/"; operator = peek()) {
      index++;
      const right = operand(depth);
      value = finite(operator === "*" ? value.times(right) : value.dividedBy(right));
    }
    return value;
  }

  function sum(depth: number): Decimal {
    let value = product(depth);
    for (let operator = peek(); operator === "+" || operator === "-"; operator = peek()) {
      index++;
      const right = product(depth);
      value = finite(operator === "+" ? value.plus(right) : value.minus(right));
    }
    return value;
  }

  const value = sum(0);
  if (peek() !== undefined) invalid();
  return value.toNumber();
}
