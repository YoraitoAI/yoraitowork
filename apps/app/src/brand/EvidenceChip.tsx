import { Paperclip } from "lucide-react";
import { cn } from "@/lib/utils";

export type EvidenceChipProps = {
  artefacts: number;
  exceptions?: number;
  className?: string;
};

function plural(count: number, singular: string, pluralForm: string) {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function EvidenceChip({ artefacts, exceptions = 0, className }: EvidenceChipProps) {
  return (
    <span className={cn("yp-evidence-chip", className)} data-testid="evidence-chip">
      <Paperclip aria-hidden="true" size={13} strokeWidth={1.75} />
      <span>{plural(artefacts, "artefact", "artefacts")}</span>
      <span aria-hidden="true">·</span>
      <span>{plural(exceptions, "exception", "exceptions")}</span>
    </span>
  );
}
