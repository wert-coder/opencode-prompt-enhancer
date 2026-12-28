import { describe, expect, test } from "bun:test"
import {
  ENHANCE_STATUS_LABELS,
  footerStatusText,
  footerTone,
  isContextEnabled,
  toggleContextEnabled,
} from "../plugin/status"

describe("footer status", () => {
  test("labels are fixed", () => {
    expect(ENHANCE_STATUS_LABELS).toEqual({
      ready: "✨ ready",
      rewriting: "✨ rewriting…",
      failed: "✨ failed",
    })
  })

  test("ready stays plain while rewriting and failed use distinct tones", () => {
    expect(footerTone("ready")).toBe("muted")
    expect(footerTone("rewriting")).toBe("info")
    expect(footerTone("failed")).toBe("error")
  })

  test("context on shows only the status label", () => {
    expect(footerStatusText("ready", true)).toBe("✨ ready")
    expect(footerStatusText("rewriting", true)).toBe("✨ rewriting…")
    expect(footerStatusText("failed", true)).toBe("✨ failed")
  })

  test("context off is visible next to every status", () => {
    expect(footerStatusText("ready", false)).toBe("✨ ready · context off")
    expect(footerStatusText("rewriting", false)).toBe("✨ rewriting… · context off")
    expect(footerStatusText("failed", false)).toBe("✨ failed · context off")
  })
})

describe("context toggle", () => {
  test("absent stored value defaults to on", () => {
    expect(isContextEnabled(undefined)).toBe(true)
    expect(isContextEnabled(true)).toBe(true)
    expect(isContextEnabled(false)).toBe(false)
  })

  test("toggling flips the setting and treats absent as on", () => {
    expect(toggleContextEnabled(undefined)).toBe(false)
    expect(toggleContextEnabled(true)).toBe(false)
    expect(toggleContextEnabled(false)).toBe(true)
  })
})
