import { cn } from "@/lib/utils";
import { formatMoney, type MoneyFormatOptions } from "./format-money";

export type MoneyProps = MoneyFormatOptions & {
  value: number;
  className?: string;
  "data-testid"?: string;
};

export function Money({ value, className, currency, showCurrency, zero, ...rest }: MoneyProps) {
  const text = formatMoney(value, { currency, showCurrency, zero });
  const negative = Number.isFinite(value) && value < 0;

  return (
    <span
      className={cn("amount", negative && "amount-negative", className)}
      data-money
      data-negative={negative ? "true" : undefined}
      data-value={Number.isFinite(value) ? value : undefined}
      {...rest}
    >
      {text}
    </span>
  );
}
