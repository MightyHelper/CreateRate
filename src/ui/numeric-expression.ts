type Fraction = [numerator: bigint, denominator: bigint];

const maxComponent = 1n << 32768n;
// Midpoint between the largest finite double and 2 ** 1024.
const overflow = (2n ** 54n - 1n) << 970n;

function tooLarge(): never { throw new Error("Expression is too large"); }

function fraction(numerator: bigint, denominator: bigint): Fraction {
  if (denominator === 0n) throw new Error("Values must be finite and non-negative");
  if (numerator === 0n) return [0n, 1n];
  if (denominator < 0n) return fraction(-numerator, -denominator);
  const magnitude = numerator < 0n ? -numerator : numerator;
  if (magnitude >= overflow * denominator) throw new Error("Values must be finite and non-negative");
  let gcd = magnitude;
  for (let remainder = denominator; remainder !== 0n;) {
    [gcd, remainder] = [remainder, gcd % remainder];
  }
  if (magnitude / gcd >= maxComponent || denominator / gcd >= maxComponent) tooLarge();
  return [numerator / gcd, denominator / gcd];
}

function fractionToNumber([numerator, denominator]: Fraction): number {
  if (numerator === 0n) return 0;
  const negative = numerator < 0n;
  const magnitude = negative ? -numerator : numerator;
  let exponent = magnitude.toString(2).length - denominator.toString(2).length;
  if (exponent >= 0
    ? magnitude < denominator << BigInt(exponent)
    : magnitude << BigInt(-exponent) < denominator) exponent--;

  // Round the exact ratio to the nearest double, including subnormals and ties.
  const shift = Math.max(exponent - 52, -1074);
  const scaledNumerator = magnitude << BigInt(Math.max(0, -shift));
  const scaledDenominator = denominator << BigInt(Math.max(0, shift));
  let significand = scaledNumerator / scaledDenominator;
  const twiceRemainder = 2n * (scaledNumerator % scaledDenominator);
  if (twiceRemainder > scaledDenominator || (twiceRemainder === scaledDenominator && significand % 2n !== 0n)) significand++;
  const value = Number(significand) * 2 ** shift;
  return negative ? -value : value;
}

export function evaluateNumericExpression(source: string): number {
  if (source.length > 4096) tooLarge();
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

  function operand(depth: number): Fraction {
    let sign = 1n;
    let token = peek();
    while (token === "+" || token === "-") {
      if (token === "-") sign = -sign;
      index++;
      token = peek();
    }
    if (token === "(") {
      if (depth >= 128) invalid();
      index++;
      const [numerator, denominator] = sum(depth + 1);
      if (peek() !== ")") invalid();
      index++;
      return [sign * numerator, denominator];
    }
    number.lastIndex = index;
    const match = number.exec(source);
    if (!match) return invalid();
    index = number.lastIndex;
    const [mantissa, exponent = "0"] = match[0].split(/e/i);
    const [whole, decimals = ""] = mantissa.split(".");
    const numerator = sign * BigInt(whole + decimals);
    if (numerator === 0n) return [0n, 1n];
    const scale = Number(exponent) - decimals.length;
    if (Math.abs(scale) > 8192) tooLarge();
    return scale < 0 ? fraction(numerator, 10n ** BigInt(-scale)) : fraction(numerator * 10n ** BigInt(scale), 1n);
  }

  function product(depth: number): Fraction {
    let [numerator, denominator] = operand(depth);
    for (let operator = peek(); operator === "*" || operator === "/"; operator = peek()) {
      index++;
      const [rightNumerator, rightDenominator] = operand(depth);
      [numerator, denominator] = operator === "*"
        ? fraction(numerator * rightNumerator, denominator * rightDenominator)
        : fraction(numerator * rightDenominator, denominator * rightNumerator);
    }
    return [numerator, denominator];
  }

  function sum(depth: number): Fraction {
    let [numerator, denominator] = product(depth);
    for (let operator = peek(); operator === "+" || operator === "-"; operator = peek()) {
      index++;
      const [rightNumerator, rightDenominator] = product(depth);
      const signedRight = operator === "+" ? rightNumerator : -rightNumerator;
      [numerator, denominator] = fraction(numerator * rightDenominator + signedRight * denominator, denominator * rightDenominator);
    }
    return [numerator, denominator];
  }

  const value = sum(0);
  if (peek() !== undefined) invalid();
  return fractionToNumber(value);
}
