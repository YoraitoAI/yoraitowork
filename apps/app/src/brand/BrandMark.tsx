import { cn } from "@/lib/utils";

export type BrandMarkProps = {
  className?: string;
  compact?: boolean;
  wordmark?: string;
};

export function BrandMark({ className, compact = false, wordmark = "Yoraito" }: BrandMarkProps) {
  return (
    <span
      className={cn("yp-brand-mark", compact && "yp-brand-mark--compact", className)}
      aria-label={wordmark}
      data-testid="brand-mark"
    >
      <span className="yp-brand-mark__glyph" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
          <path d="M5 5.5 12 13l7-7.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M12 13v6" stroke="#f7f3ea" strokeWidth="2.4" strokeLinecap="round" />
          <circle cx="12" cy="20" r="1.25" fill="currentColor" />
        </svg>
      </span>
      {compact ? null : <span className="yp-brand-mark__word">{wordmark}</span>}
    </span>
  );
}
