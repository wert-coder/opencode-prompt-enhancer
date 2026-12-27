import { describe, expect, test } from "bun:test"
import { errorMessage, shortError } from "../plugin/errors"

describe("errorMessage", () => {
  test("reads Error messages", () => {
    expect(errorMessage(new Error("request timed out"))).toBe("request timed out")
  })

  test("reads strings", () => {
    expect(errorMessage("plain failure")).toBe("plain failure")
  })

  test("reads message fields from plain objects", () => {
    expect(errorMessage({ message: "from object" })).toBe("from object")
  })

  test("serializes values without a message", () => {
    expect(errorMessage({ code: "E_TIMEOUT" })).toBe('{"code":"E_TIMEOUT"}')
  })

  test("falls back for unserializable values", () => {
    const cyclic: { self?: unknown } = {}
    cyclic.self = cyclic
    expect(errorMessage(cyclic)).toContain("object")
  })
})

describe("shortError", () => {
  test("collapses whitespace into one line", () => {
    expect(shortError(new Error("  first line\n\n  second line  "))).toBe("first line second line")
  })

  test("uses a fallback for an empty message", () => {
    expect(shortError(new Error("   "))).toBe("Unknown error")
    expect(shortError("")).toBe("Unknown error")
  })

  test("truncates long messages with an ellipsis", () => {
    const result = shortError("x".repeat(300), 40)
    expect(result).toHaveLength(40)
    expect(result.endsWith("…")).toBe(true)
  })

  test("keeps short messages untouched", () => {
    expect(shortError("could not copy")).toBe("could not copy")
  })
})
