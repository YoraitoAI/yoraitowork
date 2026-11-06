"use client"

import { BanknotesIcon, ChartBarSquareIcon, ShieldCheckIcon } from "@heroicons/react/24/solid"

import {
  DescriptiveButton,
  DescriptiveButtonContent,
  DescriptiveButtonDescription,
  DescriptiveButtonIcon,
  DescriptiveButtonTitle,
} from "@/components/descriptive-button"
import { withFinanceToolRule } from "@/lib/finance-prompt-rules"
import { cn } from "@/lib/utils"

export const FINANCE_QUICK_START = [
  {
    id: "close-flow",
    title: "Build a close flow",
    description: "Freeze a repeatable process with checks and evidence",
    prompt: withFinanceToolRule("Help me create a frozen close flow. Ask for the process and files, draft the steps and checks, and do not run any write without approval."),
    Icon: BanknotesIcon,
  },
  {
    id: "working-capital",
    title: "Working capital",
    description: "DSO, DIO, DPO, cash conversion cycle",
    prompt: withFinanceToolRule("Calculate our working capital: DSO, DIO, DPO, and the cash conversion cycle. Ask for the period figures you need."),
    Icon: ChartBarSquareIcon,
  },
  {
    id: "earnings-quality",
    title: "Earnings quality",
    description: "Cash conversion, accruals, and flags",
    prompt: withFinanceToolRule("Assess our quality of earnings: cash conversion, accrual ratio, and any flags. Ask for the figures you need."),
    Icon: ShieldCheckIcon,
  },
] as const

export function FinanceQuickStart({
  onPrompt,
  className,
}: {
  onPrompt: (prompt: string) => void
  className?: string
}) {
  return (
    <section className={cn("flex flex-col gap-3", className)} data-testid="finance-quick-start">
      <div>
        <p className="text-muted-foreground font-medium select-none">Finance tools are already installed:</p>
        <p className="text-muted-foreground/80 text-xs">Ask in plain English. Every answer shows the tool and its evidence.</p>
      </div>
      <div className="grid min-w-0 gap-2 @lg:grid-cols-3">
        {FINANCE_QUICK_START.map((item) => (
          <DescriptiveButton
            key={item.id}
            orientation="vertical"
            data-testid={`finance-quick-start-${item.id}`}
            onClick={() => onPrompt(item.prompt)}
          >
            <DescriptiveButtonIcon>
              <item.Icon className="size-6 text-emerald-10" aria-hidden />
            </DescriptiveButtonIcon>
            <DescriptiveButtonContent>
              <DescriptiveButtonTitle>{item.title}</DescriptiveButtonTitle>
              <DescriptiveButtonDescription>{item.description}</DescriptiveButtonDescription>
            </DescriptiveButtonContent>
          </DescriptiveButton>
        ))}
      </div>
    </section>
  )
}
