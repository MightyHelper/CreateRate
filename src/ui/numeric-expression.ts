export function evaluateNumericExpression(source: string, { convert = (value: number) => value, round = true } = {}): number {
  const number = /(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/iy;
  const whitespace = /\s*/y;
  let index = 0;
  let calculated = false;

  function peek(): string | undefined {
    whitespace.lastIndex = index;
    whitespace.exec(source);
    index = whitespace.lastIndex;
    return source[index];
  }

  function invalid(): never { throw new Error("Enter a valid number or arithmetic expression"); }

  function finite(value: number): number {
    if (!Number.isFinite(value)) throw new Error("Values must be finite and non-negative");
    return value;
  }

  function operand(depth: number): number {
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
      return sign * value;
    }
    number.lastIndex = index;
    const match = number.exec(source);
    if (!match) return invalid();
    index = number.lastIndex;
    return sign * finite(Number(match[0]));
  }

  function product(depth: number): number {
    let value = operand(depth);
    for (let operator = peek(); operator === "*" || operator === "/"; operator = peek()) {
      calculated = true;
      index++;
      const right = operand(depth);
      value = finite(operator === "*" ? value * right : value / right);
    }
    return value;
  }

  function sum(depth: number): number {
    let value = product(depth);
    for (let operator = peek(); operator === "+" || operator === "-"; operator = peek()) {
      calculated = true;
      index++;
      const right = product(depth);
      value = finite(operator === "+" ? value + right : value - right);
    }
    return value;
  }

  const value = sum(0);
  if (peek() !== undefined) invalid();
  if (value < 0) return value;
  const converted = finite(convert(value));
  if (!round || !calculated || Number.isInteger(converted)) return converted;
  return Number(converted.toPrecision(12));
}
