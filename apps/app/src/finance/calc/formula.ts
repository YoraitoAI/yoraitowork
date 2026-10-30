export type WorkbookCell = {
  ref: string;
  value?: number | string | null;
  formula?: string;
};

export type WorkbookSheet = {
  name: string;
  cells: Record<string, WorkbookCell>;
};

export type WorkbookModel = {
  id: string;
  name: string;
  sheets: WorkbookSheet[];
};

export type FormulaErrorCode =
  | "invalid_formula"
  | "unknown_cell"
  | "not_numeric"
  | "cycle"
  | "unknown_function";

export class FormulaError extends Error {
  readonly code: FormulaErrorCode;

  constructor(code: FormulaErrorCode, message: string) {
    super(message);
    this.name = "FormulaError";
    this.code = code;
  }
}

type Token =
  | { type: "number"; value: number }
  | { type: "ref"; value: string }
  | { type: "ident"; value: string }
  | { type: "op"; value: "+" | "-" | "*" | "/" }
  | { type: "lparen" }
  | { type: "rparen" }
  | { type: "comma" }
  | { type: "colon" };

const CELL_REF = /^[A-Z]+[1-9][0-9]*$/;
const IDENT = /^[A-Z][A-Z0-9_.]*$/;

function tokenize(input: string): Token[] {
  const source = input.trim().replace(/^=/, "");
  const tokens: Token[] = [];
  let index = 0;

  while (index < source.length) {
    const char = source[index]!;
    if (/\s/.test(char)) {
      index += 1;
      continue;
    }
    if (char === "(") {
      tokens.push({ type: "lparen" });
      index += 1;
      continue;
    }
    if (char === ")") {
      tokens.push({ type: "rparen" });
      index += 1;
      continue;
    }
    if (char === ",") {
      tokens.push({ type: "comma" });
      index += 1;
      continue;
    }
    if (char === ":") {
      tokens.push({ type: "colon" });
      index += 1;
      continue;
    }
    if (char === "+" || char === "-" || char === "*" || char === "/") {
      tokens.push({ type: "op", value: char });
      index += 1;
      continue;
    }
    if (/[0-9.]/.test(char)) {
      const match = /^[0-9]+(?:\.[0-9]+)?/.exec(source.slice(index));
      if (!match) throw new FormulaError("invalid_formula", `Bad number at ${index}`);
      tokens.push({ type: "number", value: Number(match[0]) });
      index += match[0].length;
      continue;
    }
    if (/[A-Za-z]/.test(char)) {
      const match = /^[A-Za-z][A-Za-z0-9_.]*/.exec(source.slice(index));
      if (!match) throw new FormulaError("invalid_formula", `Bad reference at ${index}`);
      const raw = match[0].toUpperCase();
      tokens.push(
        CELL_REF.test(raw)
          ? { type: "ref", value: raw }
          : { type: "ident", value: raw },
      );
      index += match[0].length;
      continue;
    }
    throw new FormulaError("invalid_formula", `Unexpected character ${char}`);
  }

  return tokens;
}

function columnIndex(letters: string): number {
  let value = 0;
  for (const char of letters) value = value * 26 + (char.charCodeAt(0) - 64);
  return value;
}

function rowIndex(ref: string): number {
  return Number(ref.replace(/^[A-Z]+/, ""));
}

function refsInRange(start: string, end: string): string[] {
  const startColumn = columnIndex(start.replace(/[0-9]+$/, ""));
  const endColumn = columnIndex(end.replace(/[0-9]+$/, ""));
  const startRow = rowIndex(start);
  const endRow = rowIndex(end);
  const minColumn = Math.min(startColumn, endColumn);
  const maxColumn = Math.max(startColumn, endColumn);
  const minRow = Math.min(startRow, endRow);
  const maxRow = Math.max(startRow, endRow);
  const refs: string[] = [];
  for (let row = minRow; row <= maxRow; row += 1) {
    for (let column = minColumn; column <= maxColumn; column += 1) {
      let letters = "";
      let value = column;
      while (value > 0) {
        const remainder = (value - 1) % 26;
        letters = String.fromCharCode(65 + remainder) + letters;
        value = Math.floor((value - 1) / 26);
      }
      refs.push(`${letters}${row}`);
    }
  }
  return refs;
}

export type FormulaResult = {
  value: number;
  refs: string[];
};

/** Bounded formula evaluator: numbers, cell refs, ranges in SUM, + - * /, parentheses, ABS. */
export function evaluateFormula(
  formula: string,
  resolve: (ref: string) => number,
): FormulaResult {
  const tokens = tokenize(formula);
  const refs = new Set<string>();
  let position = 0;

  const peek = () => tokens[position];
  const consume = () => tokens[position++];

  const expect = (type: Token["type"]) => {
    const token = consume();
    if (!token || token.type !== type) {
      throw new FormulaError("invalid_formula", `Expected ${type}`);
    }
    return token;
  };

  const parsePrimary = (): number => {
    const token = consume();
    if (!token) throw new FormulaError("invalid_formula", "Unexpected end of formula");

    if (token.type === "number") return token.value;

    if (token.type === "op" && (token.value === "-" || token.value === "+")) {
      const value = parsePrimary();
      return token.value === "-" ? -value : value;
    }

    if (token.type === "lparen") {
      const value = parseExpression();
      expect("rparen");
      return value;
    }

    if (token.type === "ref") {
      refs.add(token.value);
      const next = peek();
      if (next?.type === "colon") {
        consume();
        const end = consume();
        if (!end || end.type !== "ref") {
          throw new FormulaError("invalid_formula", "Bad range");
        }
        const range = refsInRange(token.value, end.value);
        range.forEach((ref) => refs.add(ref));
        return range.reduce((sum, ref) => sum + resolve(ref), 0);
      }
      return resolve(token.value);
    }

    if (token.type === "ident") {
      expect("lparen");
      const name = token.value;
      const args: number[] = [];
      if (peek()?.type !== "rparen") {
        args.push(parseExpression());
        while (peek()?.type === "comma") {
          consume();
          args.push(parseExpression());
        }
      }
      expect("rparen");
      if (name === "SUM") return args.reduce((sum, value) => sum + value, 0);
      if (name === "ABS") {
        if (args.length !== 1) throw new FormulaError("invalid_formula", "ABS takes one argument");
        return Math.abs(args[0]!);
      }
      throw new FormulaError("unknown_function", `Unknown function ${name}`);
    }

    throw new FormulaError("invalid_formula", `Unexpected token ${token.type}`);
  };

  const parseTerm = (): number => {
    let value = parsePrimary();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/[*\/]/)) {
      const operator = (consume() as { value: "*" | "/" }).value;
      const right = parsePrimary();
      if (operator === "/" && right === 0) {
        throw new FormulaError("not_numeric", "Division by zero");
      }
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };

  const parseExpression = (): number => {
    let value = parseTerm();
    while (peek()?.type === "op" && (peek() as { value: string }).value.match(/[+-]/)) {
      const operator = (consume() as { value: "+" | "-" }).value;
      const right = parseTerm();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };

  const value = parseExpression();
  if (position !== tokens.length) {
    throw new FormulaError("invalid_formula", "Trailing tokens");
  }
  if (!Number.isFinite(value)) {
    throw new FormulaError("not_numeric", "Formula did not produce a finite number");
  }
  return { value, refs: [...refs] };
}

export function evaluateCell(
  sheet: WorkbookSheet,
  ref: string,
  stack: Set<string> = new Set(),
): FormulaResult {
  const cell = sheet.cells[ref];
  if (!cell) throw new FormulaError("unknown_cell", `Unknown cell ${ref}`);
  if (stack.has(ref)) throw new FormulaError("cycle", `Circular reference at ${ref}`);

  if (!cell.formula) {
    if (typeof cell.value !== "number") {
      throw new FormulaError("not_numeric", `Cell ${ref} is not numeric`);
    }
    return { value: cell.value, refs: [] };
  }

  const nextStack = new Set(stack);
  nextStack.add(ref);
  const direct = evaluateFormula(cell.formula, (childRef) => {
    const child = evaluateCell(sheet, childRef, nextStack);
    return child.value;
  });

  const refs = new Set(direct.refs);
  for (const childRef of [...refs]) {
    const child = sheet.cells[childRef];
    if (child?.formula) {
      const nested = evaluateCell(sheet, childRef, nextStack);
      nested.refs.forEach((ref) => refs.add(ref));
    }
  }

  return { value: direct.value, refs: [...refs].sort() };
}
