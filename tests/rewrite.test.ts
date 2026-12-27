import { describe, expect, test } from "bun:test"
import {
  buildRewritePrompt,
  createRunGuard,
  modelFromOption,
  promptModelToRewriteModel,
  resolveRewriteModel,
  rewriteDraft,
  type RewriteGenerateInput,
  type RewriteGenerateOptions,
} from "../plugin/rewrite"

describe("model resolution", () => {
  test("an explicit options.model wins over the prompt model", () => {
    const result = resolveRewriteModel(
      { model: { providerID: "anthropic", modelID: "claude-example", variant: "fast" } },
      { providerID: "openai", modelID: "gpt-example" },
    )
    expect(result).toEqual({
      ok: true,
      model: { providerID: "anthropic", id: "claude-example", variant: "fast" },
    })
  })

  test("falls back to the current prompt model", () => {
    const result = resolveRewriteModel({}, { providerID: "openai", modelID: "gpt-example" })
    expect(result).toEqual({ ok: true, model: { providerID: "openai", id: "gpt-example" } })
  })

  test("keeps a prompt model variant", () => {
    const result = resolveRewriteModel(undefined, {
      providerID: "openai",
      modelID: "gpt-example",
      variant: "high",
    })
    expect(result).toEqual({ ok: true, model: { providerID: "openai", id: "gpt-example", variant: "high" } })
  })

  test("omits the model when neither option nor prompt model is set", () => {
    expect(resolveRewriteModel({}, undefined)).toEqual({ ok: true, model: undefined })
    expect(resolveRewriteModel(undefined, undefined)).toEqual({ ok: true, model: undefined })
    expect(promptModelToRewriteModel(undefined)).toBeUndefined()
    expect(promptModelToRewriteModel({ providerID: " ", modelID: "gpt-example" })).toBeUndefined()
  })

  test("accepts an empty/absent model option", () => {
    expect(modelFromOption(undefined)).toEqual({ ok: true, model: undefined })
    expect(modelFromOption({})).toEqual({ ok: true, model: undefined })
    expect(modelFromOption({ model: null })).toEqual({ ok: true, model: undefined })
  })

  test("rejects malformed model options with a helpful message", () => {
    for (const options of [
      "bad",
      [],
      { model: "openai/gpt-example" },
      { model: { providerID: "openai" } },
      { model: { modelID: "gpt-example" } },
      { model: { providerID: "", modelID: "gpt-example" } },
      { model: { providerID: "openai", modelID: "  " } },
      { model: { providerID: "openai", modelID: "gpt-example", variant: "" } },
    ]) {
      const result = resolveRewriteModel(options, { providerID: "fallback", modelID: "should-not-use" })
      expect(result.ok).toBe(false)
      if (!result.ok) expect(result.message).toContain("Invalid Enhancer model option")
    }
  })
})

describe("buildRewritePrompt", () => {
  test("includes the rewriter instructions and the draft", () => {
    const prompt = buildRewritePrompt("fix the login bug\nkeep it small")
    expect(prompt).toContain("Return only the rewritten prompt")
    expect(prompt).toContain("Do not answer or execute the request")
    expect(prompt).toContain("## Draft\nfix the login bug\nkeep it small")
  })
})

describe("rewriteDraft", () => {
  test("sends the prompt and model, then returns trimmed text", async () => {
    const calls: Array<{ input: RewriteGenerateInput; options: RewriteGenerateOptions | undefined }> = []
    const outcome = await rewriteDraft({
      draft: "make the button blue",
      model: { providerID: "test", id: "mock" },
      generate: async (input, options) => {
        calls.push({ input, options })
        return { text: "\n  Make the button blue.  \n" }
      },
    })
    expect(outcome).toEqual({ ok: true, text: "Make the button blue." })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.input.model).toEqual({ providerID: "test", id: "mock" })
    expect(calls[0]?.input.prompt).toBe(buildRewritePrompt("make the button blue"))
    expect(calls[0]?.options?.signal).toBeInstanceOf(AbortSignal)
    expect(calls[0]?.options?.signal?.aborted).toBe(false)
  })

  test("omits model when none is resolved so the server picks its default", async () => {
    let seen: RewriteGenerateInput | undefined
    const outcome = await rewriteDraft({
      draft: "hello",
      generate: async (input) => {
        seen = input
        return { text: "Hello there" }
      },
    })
    expect(outcome).toEqual({ ok: true, text: "Hello there" })
    expect(seen).toBeDefined()
    expect(seen !== undefined && "model" in seen).toBe(false)
  })

  test("returns generation errors as a short failure message", async () => {
    const outcome = await rewriteDraft({
      draft: "hello",
      generate: async () => {
        throw new Error("Model not found: test/missing\nmore detail")
      },
    })
    expect(outcome).toEqual({
      ok: false,
      kind: "error",
      message: "Rewrite failed: Model not found: test/missing more detail",
    })
  })

  test("normalizes non-Error failures", async () => {
    const outcome = await rewriteDraft({
      draft: "hello",
      generate: async () => {
        throw "network down"
      },
    })
    expect(outcome).toEqual({ ok: false, kind: "error", message: "Rewrite failed: network down" })
  })

  test("rejects empty or invalid responses without throwing", async () => {
    const empty = await rewriteDraft({
      draft: "hello",
      generate: async () => ({ text: "  \n\t " }),
    })
    expect(empty).toEqual({
      ok: false,
      kind: "error",
      message: "Rewrite failed: the model returned an empty rewrite.",
    })
    const invalid = await rewriteDraft({
      draft: "hello",
      generate: async () => ({ text: undefined as unknown as string }),
    })
    expect(invalid).toEqual({
      ok: false,
      kind: "error",
      message: "Rewrite failed: the model returned an invalid response.",
    })
  })

  test("times out and aborts a request that never resolves", async () => {
    let signal: AbortSignal | undefined
    const started = Date.now()
    const outcome = await rewriteDraft({
      draft: "hello",
      timeoutMs: 30,
      generate: (_input, options) => {
        signal = options?.signal
        return new Promise(() => {})
      },
    })
    expect(outcome).toEqual({ ok: false, kind: "timeout", message: "Rewrite timed out after 0.03s." })
    expect(signal?.aborted).toBe(true)
    expect(Date.now() - started).toBeLessThan(1000)
  })

  test("reports a timeout even when the aborted request rejects", async () => {
    const outcome = await rewriteDraft({
      draft: "hello",
      timeoutMs: 25,
      generate: (_input, options) =>
        new Promise((_, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new Error("The operation was aborted.")))
        }),
    })
    expect(outcome).toEqual({ ok: false, kind: "timeout", message: "Rewrite timed out after 0.025s." })
  })

  test("cancels on an external abort and aborts the request signal", async () => {
    const external = new AbortController()
    let requestSignal: AbortSignal | undefined
    const pending = rewriteDraft({
      draft: "hello",
      signal: external.signal,
      generate: (_input, options) => {
        requestSignal = options?.signal
        return new Promise(() => {})
      },
    })
    external.abort()
    const outcome = await pending
    expect(outcome).toEqual({ ok: false, kind: "cancelled", message: "Rewrite cancelled." })
    expect(requestSignal?.aborted).toBe(true)
  })

  test("does not call the model when already cancelled", async () => {
    const external = new AbortController()
    external.abort()
    let called = false
    const outcome = await rewriteDraft({
      draft: "hello",
      signal: external.signal,
      generate: async () => {
        called = true
        return { text: "nope" }
      },
    })
    expect(outcome).toEqual({ ok: false, kind: "cancelled", message: "Rewrite cancelled." })
    expect(called).toBe(false)
  })
})

describe("createRunGuard", () => {
  test("blocks a second run until the first releases", () => {
    const guard = createRunGuard()
    expect(guard.active).toBe(false)
    const release = guard.tryStart()
    expect(release).toBeDefined()
    expect(guard.active).toBe(true)
    expect(guard.tryStart()).toBeUndefined()
    expect(guard.tryStart()).toBeUndefined()
    release?.()
    expect(guard.active).toBe(false)
    const next = guard.tryStart()
    expect(next).toBeDefined()
    next?.()
  })

  test("releasing twice does not unlock a newer run", () => {
    const guard = createRunGuard()
    const first = guard.tryStart()
    first?.()
    const second = guard.tryStart()
    first?.()
    expect(guard.active).toBe(true)
    expect(guard.tryStart()).toBeUndefined()
    second?.()
    expect(guard.active).toBe(false)
  })
})
