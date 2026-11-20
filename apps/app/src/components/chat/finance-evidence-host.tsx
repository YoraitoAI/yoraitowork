"use client"

import { useCallback } from "react"
import type { DynamicToolUIPart } from "ai"

import { FinanceEvidenceCard } from "@/components/tools/finance-evidence"
import { financeArtifactTarget, openArtifactInPanel } from "@/react-app/domains/finance-flows/artifact-handoff"
import { useMessageList } from "./message-list-provider"

/**
 * The finance result card inside a chat: a file the tool wrote can be opened beside the chat through the same hand-off
 * the Flows page uses. It is an offer (a button), never an automatic open.
 */
export function FinanceEvidenceHost({ part }: { part: DynamicToolUIPart }) {
  const { sessionId } = useMessageList()
  const resolveOpen = useCallback(
    (path: string) => {
      // Without a workspace root only an absolute path or a URL can be opened.
      const target = financeArtifactTarget(path, undefined)
      return target ? () => void openArtifactInPanel(sessionId, target) : null
    },
    [sessionId],
  )
  return <FinanceEvidenceCard part={part} resolveOpen={resolveOpen} />
}
