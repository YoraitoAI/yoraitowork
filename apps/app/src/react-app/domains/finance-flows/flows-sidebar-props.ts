import { isYoraitoDistribution } from "@/app/lib/distribution";

/** The sidebar's Flows entry exists only in the YoraitoWork build; plain OpenWork gets no Flows wiring at all. */
export function flowsSidebarProps(
  open: boolean,
  onOpen: () => void,
  yoraito: boolean = isYoraitoDistribution(),
): { flowsActive?: boolean; onOpenFlows?: () => void } {
  return yoraito ? { flowsActive: open, onOpenFlows: onOpen } : {};
}
