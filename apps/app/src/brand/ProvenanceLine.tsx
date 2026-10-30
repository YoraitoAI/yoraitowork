import { cn } from "@/lib/utils";

export type ProvenanceLineProps = {
  actor: string;
  at: string;
  source: string;
  /** Use "produced by" for read-only tool output; default is the approval line. */
  verb?: string;
  className?: string;
};

/** Permanent provenance strip for system/AI-produced figures. */
export function ProvenanceLine({ actor, at, source, verb = "approved by", className }: ProvenanceLineProps) {
  return (
    <p className={cn("yp-provenance", className)} data-testid="provenance-line">
      {verb} {actor} · {at} · src: {source}
    </p>
  );
}
