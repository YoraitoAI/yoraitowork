import { describe, expect, test } from "bun:test"

import { describeChatToolFailure, isDeclinedToolCall } from "./error-attribution"

describe("a declined permission request", () => {
  // The v2 engine stores this exact text when the person presses Deny (installed 0.1.0-alpha.9, websearch denied).
  const v2 = "The user declined this tool call"
  const v1 = "The user rejected permission to use this specific tool call."

  test("is recognised from both engines", () => {
    expect(isDeclinedToolCall(v2)).toBe(true)
    expect(isDeclinedToolCall(v1)).toBe(true)
    expect(isDeclinedToolCall("The user rejected permission to use this specific tool call with the following feedback: no")).toBe(true)
  })

  test("says the person declined and how to carry on, not that the action failed", () => {
    const text = describeChatToolFailure(v2)
    expect(text).toContain("You declined this step")
    expect(text).not.toContain("couldn")
    expect(text).not.toContain("Check the details")
  })

  test("other failures keep their wording", () => {
    expect(isDeclinedToolCall("fetch failed")).toBe(false)
    expect(describeChatToolFailure("Request timed out")).toContain("didn’t respond in time")
    expect(describeChatToolFailure("something odd")).toBe("This action couldn’t finish. Check the details before trying again.")
  })
})
