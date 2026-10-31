# Staged authoring/replay engine

This directory is restored deliberately during remediation. It is the source for
the flow recorder, cached replay, plan replay, input slots, and drift handling
that were lost when the legacy `finance.recipe.*` tool family was deleted.

It is **not** exposed as MCP tools and is **not** a second process format. The
next phase ports these mechanics into `finance/flows` and removes this
directory. Do not add new consumers here.
