import {
  Ban,
  CheckCircle2,
  Circle,
  Clock3,
  Eye,
  MinusCircle,
  RotateCcw,
  Send,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type TaskStatus =
  | "not_started"
  | "in_progress"
  | "blocked"
  | "submitted"
  | "in_review"
  | "changes_requested"
  | "completed"
  | "waived";

const STATUS: Record<TaskStatus, { label: string; icon: LucideIcon }> = {
  not_started: { label: "Not started", icon: Circle },
  in_progress: { label: "In progress", icon: Clock3 },
  blocked: { label: "Blocked", icon: Ban },
  submitted: { label: "Submitted", icon: Send },
  in_review: { label: "In review", icon: Eye },
  changes_requested: { label: "Changes requested", icon: RotateCcw },
  completed: { label: "Completed", icon: CheckCircle2 },
  waived: { label: "Waived", icon: MinusCircle },
};

export type StatusPillProps = {
  status: TaskStatus;
  label?: string;
  className?: string;
};

/** Accounting status: icon + text + colour, never colour alone. */
export function StatusPill({ status, label, className }: StatusPillProps) {
  const definition = STATUS[status];
  const Icon = definition.icon;
  return (
    <span
      className={cn("yp-status", className)}
      data-status={status}
      data-testid="status-pill"
      role="status"
    >
      <Icon aria-hidden="true" size={14} strokeWidth={1.75} />
      <span>{label ?? definition.label}</span>
    </span>
  );
}
