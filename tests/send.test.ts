import { describe, expect, test } from "bun:test"
import { sendRewrite, type SendPromptInput } from "../plugin/send"

describe("sendRewrite", () => {
  test("posts to the session with steer delivery, then refreshes", async () => {
    const events: string[] = []
    const prompts: SendPromptInput[] = []
    const outcome = await sendRewrite({
      sessionID: "ses_example",
      text: "HELLO WORLD",
      prompt: async (input) => {
        events.push("prompt")
        prompts.push(input)
        return { id: "msg_example" }
      },
      refresh: async () => {
        events.push("refresh")
      },
    })
    expect(outcome).toEqual({ ok: true })
    expect(prompts).toEqual([{ sessionID: "ses_example", text: "HELLO WORLD", delivery: "steer" }])
    expect(events).toEqual(["prompt", "refresh"])
  })

  test("returns the prompt error instead of throwing and skips refresh", async () => {
    let refreshed = false
    const outcome = await sendRewrite({
      sessionID: "ses_example",
      text: "HELLO WORLD",
      prompt: async () => {
        throw new Error("Session not found")
      },
      refresh: async () => {
        refreshed = true
      },
    })
    expect(outcome).toEqual({ ok: false, message: "Send failed: Session not found" })
    expect(refreshed).toBe(false)
  })

  test("turns non-Error prompt failures into a short message", async () => {
    const outcome = await sendRewrite({
      sessionID: "ses_example",
      text: "HELLO WORLD",
      prompt: async () => {
        throw "network down"
      },
    })
    expect(outcome).toEqual({ ok: false, message: "Send failed: network down" })
  })

  test("a refresh failure after a successful prompt still counts as sent", async () => {
    const outcome = await sendRewrite({
      sessionID: "ses_example",
      text: "HELLO WORLD",
      prompt: async () => ({ id: "msg_example" }),
      refresh: async () => {
        throw new Error("temporary read failure")
      },
    })
    expect(outcome).toEqual({ ok: true })
  })

  test("works without a refresh callback", async () => {
    const outcome = await sendRewrite({
      sessionID: "ses_example",
      text: "HELLO WORLD",
      prompt: async () => undefined,
    })
    expect(outcome).toEqual({ ok: true })
  })
})
