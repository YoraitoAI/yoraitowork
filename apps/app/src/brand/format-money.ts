export type MoneyFormatOptions = {
  currency?: string;
  showCurrency?: boolean;
  zero?: "dash" | "zero";
};

const formatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Accounting formatting: two decimals, parentheses for negatives, em dash for zero. */
export function formatMoney(value: number, options: MoneyFormatOptions = {}): string {
  if (!Number.isFinite(value)) return "—";
  if (value === 0 && (options.zero ?? "dash") === "dash") return "—";

  const absolute = formatter.format(Math.abs(value));
  const withCurrency =
    options.showCurrency && options.currency ? `${options.currency}${absolute}` : absolute;

  return value < 0 ? `(${withCurrency})` : withCurrency;
}
