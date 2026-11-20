/**
 * Recalculates the formulas of a workbook that is about to be written and compares each with the cached value that came with it.
 * A cached value is what previews and readers that do not recalculate show, so one the formula does not produce is a wrong number
 * on screen. The check covers the functions below; a formula that uses anything else is reported as not checked, never as correct.
 */

type Scalar = number | string | boolean | null;
type Value = Scalar | Scalar[][];

export type CachedSheet = { name?: string; rows: Array<Array<unknown>> };
export type CachedMismatch = { sheet: string; cell: string; formula: string; cached: Scalar; computed: Scalar };
export type CachedUnchecked = { sheet: string; cell: string; formula: string; reason: string };
export type CachedCheck = { checked: number; mismatches: CachedMismatch[]; unchecked: CachedUnchecked[] };

class Unchecked extends Error {}

type Token =
  | { type: "num"; value: number }
  | { type: "str"; value: string }
  | { type: "ref"; sheet?: string; from: string; to?: string }
  | { type: "name"; value: string }
  | { type: "op"; value: string }
  | { type: "(" | ")" | "," };

export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const letter of letters.toUpperCase()) index = index * 26 + letter.charCodeAt(0) - 64;
  return index - 1;
}

function cellAddress(ref: string): { row: number; column: number } {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d+)$/.exec(ref);
  if (!match) throw new Unchecked(`"${ref}" is not a cell reference this check reads`);
  return { column: columnIndex(match[1]!), row: Number(match[2]) - 1 };
}

function tokenize(formula: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const cell = String.raw`\$?[A-Za-z]{1,3}\$?\d+`;
  const refPattern = new RegExp(`^(?:(?:'((?:[^']|'')+)'|([A-Za-z_][A-Za-z0-9_.]*))!)?(${cell})(?::(${cell}))?`);
  while (i < formula.length) {
    const rest = formula.slice(i);
    const char = formula[i]!;
    if (/\s/.test(char)) { i += 1; continue; }
    const number = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    const ref = refPattern.exec(rest);
    if (ref && !/^[A-Za-z0-9_]/.test(rest.slice(ref[0].length))) {
      tokens.push({ type: "ref", ...(ref[1] || ref[2] ? { sheet: (ref[1] ?? ref[2])!.replace(/''/g, "'") } : {}), from: ref[3]!, ...(ref[4] ? { to: ref[4] } : {}) });
      i += ref[0].length;
    } else if (number) {
      tokens.push({ type: "num", value: Number(number[0]) });
      i += number[0].length;
    } else if (char === '"') {
      let text = "";
      i += 1;
      while (i < formula.length && !(formula[i] === '"' && formula[i + 1] !== '"')) {
        if (formula[i] === '"') i += 1;
        text += formula[i];
        i += 1;
      }
      if (i >= formula.length) throw new Unchecked("a text value in the formula is not closed");
      i += 1;
      tokens.push({ type: "str", value: text });
    } else if (/[A-Za-z_]/.test(char)) {
      const name = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(rest)![0];
      tokens.push({ type: "name", value: name.toUpperCase() });
      i += name.length;
    } else if (char === "(" || char === ")" || char === ",") {
      tokens.push({ type: char });
      i += 1;
    } else {
      const op = /^(<>|<=|>=|[-+*/^&=<>%])/.exec(rest);
      if (!op) throw new Unchecked(`"${char}" in the formula is not understood by this check`);
      tokens.push({ type: "op", value: op[1]! });
      i += op[1]!.length;
    }
  }
  return tokens;
}

const toNumber = (value: Scalar): number => {
  if (typeof value === "number") return value;
  if (value === null || value === "") return 0;
  if (typeof value === "boolean") return value ? 1 : 0;
  const parsed = Number(value);
  if (Number.isNaN(parsed)) throw new Unchecked(`"${value}" is text where a number is needed (Excel shows #VALUE!)`);
  return parsed;
};
const toText = (value: Scalar): string => value === null ? "" : typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : String(value);
const flat = (values: Value[]): Scalar[] => values.flatMap((value) => Array.isArray(value) ? value.flat() : [value]);
const numbersIn = (values: Value[]): number[] =>
  values.flatMap((value) => Array.isArray(value) ? value.flat().filter((entry): entry is number => typeof entry === "number") : [toNumber(value)]);

function compare(left: Scalar, right: Scalar, op: string): boolean {
  // Excel orders numbers before text before logical values, and compares text without regard to case.
  const rank = (value: Scalar) => typeof value === "number" || value === null ? 0 : typeof value === "string" ? 1 : 2;
  let order: number;
  if (rank(left) !== rank(right)) order = rank(left) - rank(right);
  else if (typeof left === "string" && typeof right === "string") order = left.toLowerCase() < right.toLowerCase() ? -1 : left.toLowerCase() > right.toLowerCase() ? 1 : 0;
  else order = toNumber(left) - toNumber(right);
  return op === "=" ? order === 0 : op === "<>" ? order !== 0 : op === "<" ? order < 0 : op === ">" ? order > 0 : op === "<=" ? order <= 0 : order >= 0;
}

/** A SUMIFS criterion: a value to equal, or an operator and a value. Wildcards are not checked. */
function matcher(criterion: Scalar): (value: Scalar) => boolean {
  if (typeof criterion !== "string") return (value) => compare(value, criterion, "=");
  if (/[*?~]/.test(criterion)) throw new Unchecked("a SUMIFS criterion with a wildcard");
  const parsed = /^(<>|<=|>=|=|<|>)(.*)$/.exec(criterion);
  const operator = parsed?.[1] ?? "=";
  const operand = parsed ? parsed[2]! : criterion;
  const target: Scalar = operand !== "" && !Number.isNaN(Number(operand)) ? Number(operand) : operand;
  return (value) => (typeof value === typeof target || (typeof target === "string" && operand === "")) ? compare(value, target, operator) : operator === "<>";
}

function evaluate(
  tokens: Token[],
  lookup: (sheet: string | undefined, from: string, to: string | undefined) => Value,
): Scalar {
  let position = 0;
  const peek = () => tokens[position];
  const next = () => tokens[position++];
  const scalar = (value: Value): Scalar => {
    if (Array.isArray(value)) throw new Unchecked("a range is used where one value is needed");
    return value;
  };

  const call = (name: string, args: Value[]): Scalar => {
    switch (name) {
      case "SUM": return numbersIn(args).reduce((sum, value) => sum + value, 0);
      case "MIN": { const values = numbersIn(args); return values.length ? Math.min(...values) : 0; }
      case "MAX": { const values = numbersIn(args); return values.length ? Math.max(...values) : 0; }
      case "COUNT": return numbersIn(args).length;
      case "AVERAGE": {
        const values = numbersIn(args);
        if (!values.length) throw new Unchecked("AVERAGE of no numbers (Excel shows #DIV/0!)");
        return values.reduce((sum, value) => sum + value, 0) / values.length;
      }
      case "ABS": return Math.abs(toNumber(scalar(args[0] ?? null)));
      case "ROUND": {
        const digits = Math.trunc(toNumber(scalar(args[1] ?? 0)));
        const factor = 10 ** digits;
        const value = toNumber(scalar(args[0] ?? null)) * factor;
        return Math.sign(value) * Math.round(Math.abs(value) + Number.EPSILON * Math.abs(value)) / factor;
      }
      case "NOT": return !toNumber(scalar(args[0] ?? null));
      case "AND": return flat(args).every((value) => toNumber(value) !== 0);
      case "OR": return flat(args).some((value) => toNumber(value) !== 0);
      case "SUMIFS": {
        const [sumRange, ...pairs] = args;
        if (!Array.isArray(sumRange) || pairs.length < 2 || pairs.length % 2 !== 0) throw new Unchecked("SUMIFS with arguments this check does not read");
        const tests: Array<{ range: Scalar[]; matches: (value: Scalar) => boolean }> = [];
        for (let k = 0; k < pairs.length; k += 2) {
          const range = pairs[k];
          if (!Array.isArray(range)) throw new Unchecked("SUMIFS criteria range is not a range");
          tests.push({ range: range.flat(), matches: matcher(scalar(pairs[k + 1]!)) });
        }
        const sums = sumRange.flat();
        return sums.reduce<number>((total, value, index) =>
          tests.every((test) => test.matches(test.range[index] ?? null)) && typeof value === "number" ? total + value : total, 0);
      }
      default: throw new Unchecked(`${name} is not a function this check can compute`);
    }
  };

  // IF evaluates only the branch it takes, as Excel does, so an error in the other branch does not count.
  const parseIf = (): Scalar => {
    const parts: Token[][] = [[]];
    let depth = 0;
    for (;;) {
      const token = next();
      if (!token) throw new Unchecked("IF is not closed");
      if (token.type === ")" && depth === 0) break;
      if (token.type === "," && depth === 0) { parts.push([]); continue; }
      if (token.type === "(") depth += 1;
      if (token.type === ")") depth -= 1;
      parts[parts.length - 1]!.push(token);
    }
    if (parts.length < 2 || parts.length > 3 || parts.some((part, index) => part.length === 0 && index < 2)) throw new Unchecked("IF with arguments this check does not read");
    const taken = toNumber(evaluate(parts[0]!, lookup)) !== 0 ? parts[1]! : parts[2];
    return taken && taken.length ? evaluate(taken, lookup) : taken ? 0 : false;
  };

  const primary = (): Value => {
    const token = next();
    if (!token) throw new Unchecked("the formula ends where a value is needed");
    if (token.type === "num") return token.value;
    if (token.type === "str") return token.value;
    if (token.type === "ref") return lookup(token.sheet, token.from, token.to);
    if (token.type === "(") { const value = expression(); if (next()?.type !== ")") throw new Unchecked("a bracket is not closed"); return value; }
    if (token.type === "op" && (token.value === "-" || token.value === "+")) {
      const value = toNumber(scalar(power()));
      return token.value === "-" ? -value : value;
    }
    if (token.type === "name") {
      if (token.value === "TRUE" || token.value === "FALSE") return token.value === "TRUE";
      if (next()?.type !== "(") throw new Unchecked(`${token.value} is a name this check does not read`);
      if (token.value === "IF") return parseIf();
      const args: Value[] = [];
      if (peek()?.type !== ")") {
        args.push(expression());
        while (peek()?.type === ",") { position += 1; args.push(expression()); }
      }
      if (next()?.type !== ")") throw new Unchecked(`${token.value} is not closed`);
      return call(token.value, args);
    }
    throw new Unchecked("the formula has a part this check does not read");
  };

  const percent = (): Value => {
    let value = primary();
    while (peek()?.type === "op" && (peek() as { value: string }).value === "%") { position += 1; value = toNumber(scalar(value)) / 100; }
    return value;
  };
  const power = (): Value => {
    let value = percent();
    while (peek()?.type === "op" && (peek() as { value: string }).value === "^") {
      position += 1;
      value = toNumber(scalar(value)) ** toNumber(scalar(percent()));
    }
    return value;
  };
  const term = (): Value => {
    let value = power();
    while (peek()?.type === "op" && /^[*/]$/.test((peek() as { value: string }).value)) {
      const op = (next() as { value: string }).value;
      const right = toNumber(scalar(power()));
      const left = toNumber(scalar(value));
      if (op === "/" && right === 0) throw new Unchecked("a division by zero (Excel shows #DIV/0!)");
      value = op === "*" ? left * right : left / right;
    }
    return value;
  };
  const sum = (): Value => {
    let value = term();
    while (peek()?.type === "op" && /^[+-]$/.test((peek() as { value: string }).value)) {
      const op = (next() as { value: string }).value;
      const right = toNumber(scalar(term()));
      const left = toNumber(scalar(value));
      value = op === "+" ? left + right : left - right;
    }
    return value;
  };
  const join = (): Value => {
    let value = sum();
    while (peek()?.type === "op" && (peek() as { value: string }).value === "&") {
      position += 1;
      value = toText(scalar(value)) + toText(scalar(sum()));
    }
    return value;
  };
  const expression = (): Value => {
    let value = join();
    while (peek()?.type === "op" && /^(<>|<=|>=|=|<|>)$/.test((peek() as { value: string }).value)) {
      const op = (next() as { value: string }).value;
      value = compare(scalar(value), scalar(join()), op);
    }
    return value;
  };

  const result = scalar(expression());
  if (position !== tokens.length) throw new Unchecked("the formula has a part this check does not read");
  return result;
}

const same = (cached: Scalar, computed: Scalar): boolean => {
  if (typeof cached === "number" && typeof computed === "number") return Math.abs(cached - computed) <= 1e-9 * Math.max(1, Math.abs(computed)) + 1e-9;
  return cached === computed;
};

/** Every formula that carries a cached value is recalculated from the values and formulas in the workbook. */
export function verifyCachedValues(sheets: CachedSheet[]): CachedCheck {
  const names = sheets.map((sheet, index) => sheet.name?.trim() || `Sheet${index + 1}`);
  const byName = new Map(names.map((name, index) => [name.toLowerCase(), index]));
  const result: CachedCheck = { checked: 0, mismatches: [], unchecked: [] };
  const cache = new Map<string, Scalar>();
  const active = new Set<string>();

  const cellValue = (sheetIndex: number, row: number, column: number): Scalar => {
    const raw = sheets[sheetIndex]?.rows[row]?.[column];
    if (raw === undefined || raw === null) return null;
    if (typeof raw === "object") {
      const cell = raw as { formula?: string; value?: Scalar };
      if (typeof cell.formula !== "string") return null;
      const key = `${sheetIndex}!${row},${column}`;
      if (cache.has(key)) return cache.get(key)!;
      if (active.has(key)) throw new Unchecked("a formula refers back to itself");
      active.add(key);
      try {
        const value = compute(sheetIndex, cell.formula);
        cache.set(key, value);
        return value;
      } finally { active.delete(key); }
    }
    return raw as Scalar;
  };

  const lookup = (sheetIndex: number) => (sheet: string | undefined, from: string, to: string | undefined): Value => {
    const target = sheet === undefined ? sheetIndex : byName.get(sheet.toLowerCase());
    if (target === undefined) throw new Unchecked(`the sheet "${sheet}" is not in this workbook`);
    const a = cellAddress(from);
    if (!to) return cellValue(target, a.row, a.column);
    const b = cellAddress(to);
    const rows: Scalar[][] = [];
    for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r += 1) {
      const line: Scalar[] = [];
      for (let c = Math.min(a.column, b.column); c <= Math.max(a.column, b.column); c += 1) line.push(cellValue(target, r, c));
      rows.push(line);
    }
    return rows;
  };

  const compute = (sheetIndex: number, formula: string): Scalar =>
    evaluate(tokenize(formula.replace(/^=/, "")), lookup(sheetIndex));

  sheets.forEach((sheet, sheetIndex) => {
    sheet.rows.forEach((row, r) => row.forEach((raw, c) => {
      if (raw === null || typeof raw !== "object") return;
      const cell = raw as { formula?: string; value?: Scalar };
      if (typeof cell.formula !== "string" || cell.value === undefined) return;
      const address = `${columnName(c)}${r + 1}`;
      try {
        const computed = cellValue(sheetIndex, r, c);
        result.checked += 1;
        if (!same(cell.value, computed)) result.mismatches.push({ sheet: names[sheetIndex]!, cell: address, formula: cell.formula, cached: cell.value, computed });
      } catch (error) {
        if (!(error instanceof Unchecked)) throw error;
        result.unchecked.push({ sheet: names[sheetIndex]!, cell: address, formula: cell.formula, reason: error.message });
      }
    }));
  });
  return result;
}
