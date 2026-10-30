import { cn } from "@/lib/utils";

export type BrandMarkProps = {
  className?: string;
  compact?: boolean;
  wordmark?: string;
};

/** Text wordmark until the final logo assets land. */
export function BrandMark({ className, compact = false, wordmark = "Yoraito" }: BrandMarkProps) {
  return (
    <span
      className={cn("yp-brand-mark", compact && "yp-brand-mark--compact", className)}
      aria-label={wordmark}
      data-testid="brand-mark"
    >
      <span className="yp-brand-mark__glyph" aria-hidden="true">
        Y
      </span>
      {compact ? null : <span className="yp-brand-mark__word">{wordmark}</span>}
    </span>
  );
}
