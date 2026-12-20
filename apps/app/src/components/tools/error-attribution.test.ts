import assert from "node:assert/strict"
import { test } from "node:test"

import { describeChatToolFailure, isDeclinedToolCall } from "./error-attribution"

// The v2 engine stores this exact text when the person presses Deny (installed 0.1.0-alpha.9, websearch denied).
const v2 = "The user declined this tool call"
const v1 = "The user rejected permission to use this specific tool call."

test("a declined permission request is recognised from both engines", () => {
  assert.equal(isDeclinedToolCall(v2), true)
  assert.equal(isDeclinedToolCall(v1), true)
  assert.equal(isDeclinedToolCall("The user rejected permission to use this specific tool call with the following feedback: no"), true)
})

test("a declined request says so and how to carry on, not that the action failed", () => {
  const text = describeChatToolFailure(v2)
  assert.match(text, /You declined this step/)
  assert.doesNotMatch(text, /couldn/)
  assert.doesNotMatch(text, /Check the details/)
})

test("other failures keep their wording", () => {
  assert.equal(isDeclinedToolCall("fetch failed"), false)
  assert.match(describeChatToolFailure("Request timed out"), /didn’t respond in time/)
  assert.equal(describeChatToolFailure("something odd"), "This action couldn’t finish. Check the details before trying again.")
})
