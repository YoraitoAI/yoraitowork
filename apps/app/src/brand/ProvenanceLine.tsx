import { cn } from "@/lib/utils";

export type ProvenanceLineProps = {
  actor: string;
  at: string;
  source: string;
  className?: string;
};

/** Permanent provenance strip for system/AI-produced figures. */
export function ProvenanceLine({ actor, at, source, className }: ProvenanceLineProps) {
  return (
    <p className={cn("yp-provenance", className)} data-testid="provenance-line">
      approved by {actor} · {at} · src: {source}
    </p>
  );
}
