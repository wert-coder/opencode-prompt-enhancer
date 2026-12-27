import { describe, expect, test } from "bun:test"
import {
  ACTION_LABELS,
  approvalActions,
  cycleAction,
  DEFAULT_ACTION,
  draftFromArgument,
  textViewport,
  toCapitals,
  wrappedLineCount,
} from "../plugin/draft"

describe("draftFromArgument", () => {
  test("no command argument opens the draft dialog", () => {
    expect(draftFromArgument(undefined)).toBeUndefined()
  })

  test("empty or whitespace-only slash argument opens the draft dialog", () => {
    expect(draftFromArgument("")).toBeUndefined()
    expect(draftFromArgument("   ")).toBeUndefined()
    expect(draftFromArgument("\n\t  \n")).toBeUndefined()
  })

  test("a non-empty argument is returned trimmed", () => {
    expect(draftFromArgument("  fix the flaky test  ")).toBe("fix the flaky test")
    expect(draftFromArgument("\nline one\nline two\n")).toBe("line one\nline two")
  })

  test("internal whitespace and newlines are preserved", () => {
    expect(draftFromArgument("  first   second\n\nthird  ")).toBe("first   second\n\nthird")
  })
})

describe("toCapitals", () => {
  test("uppercases letters", () => {
    expect(toCapitals("fix the flaky test")).toBe("FIX THE FLAKY TEST")
  })

  test("keeps punctuation, digits, and line breaks", () => {
    expect(toCapitals("add retry (3x)\nplease!")).toBe("ADD RETRY (3X)\nPLEASE!")
  })

  test("empty text stays empty", () => {
    expect(toCapitals("")).toBe("")
  })
})

describe("review actions", () => {
  test("cancel is the default action", () => {
    expect(DEFAULT_ACTION).toBe("cancel")
  })

  test("labels are fixed", () => {
    expect(ACTION_LABELS).toEqual({ send: "Send", copy: "Copy", cancel: "Cancel" })
  })

  test("a session offers Send, Copy, Cancel in that order", () => {
    expect(approvalActions(true)).toEqual(["send", "copy", "cancel"])
  })

  test("the home screen offers Copy and Cancel only", () => {
    expect(approvalActions(false)).toEqual(["copy", "cancel"])
  })

  test("moving right cycles and wraps around", () => {
    const actions = approvalActions(true)
    expect(cycleAction(actions, "cancel", 1)).toBe("send")
    expect(cycleAction(actions, "send", 1)).toBe("copy")
    expect(cycleAction(actions, "copy", 1)).toBe("cancel")
  })

  test("moving left cycles and wraps around", () => {
    const actions = approvalActions(true)
    expect(cycleAction(actions, "cancel", -1)).toBe("copy")
    expect(cycleAction(actions, "copy", -1)).toBe("send")
    expect(cycleAction(actions, "send", -1)).toBe("cancel")
  })

  test("home screen cycling never reaches Send", () => {
    const actions = approvalActions(false)
    expect(cycleAction(actions, "copy", 1)).toBe("cancel")
    expect(cycleAction(actions, "cancel", 1)).toBe("copy")
    expect(cycleAction(actions, "cancel", -1)).toBe("copy")
    expect(cycleAction(actions, "copy", -1)).toBe("cancel")
  })

  test("empty action list falls back to cancel", () => {
    expect(cycleAction([], "copy", 1)).toBe("cancel")
  })

  test("unknown current action falls back to cancel", () => {
    expect(cycleAction(approvalActions(false), "send", 1)).toBe("cancel")
  })
})

describe("wrappedLineCount", () => {
  test("empty text is one line", () => {
    expect(wrappedLineCount("", 20)).toBe(1)
  })

  test("counts explicit newlines and blank lines", () => {
    expect(wrappedLineCount("one\ntwo", 20)).toBe(2)
    expect(wrappedLineCount("one\n\ntwo", 20)).toBe(3)
    expect(wrappedLineCount("\n", 20)).toBe(2)
  })

  test("wraps words that exceed the column width", () => {
    expect(wrappedLineCount("aaaa bbbb", 6)).toBe(2)
    expect(wrappedLineCount("aaaa bb cc", 6)).toBe(2)
    expect(wrappedLineCount("aaaa bbbb cc", 6)).toBe(3)
  })

  test("splits long words across lines", () => {
    expect(wrappedLineCount("abcdefghij", 4)).toBe(3)
    expect(wrappedLineCount("abcdefgh x", 4)).toBe(3)
  })

  test("never divides by zero or returns less than one", () => {
    expect(wrappedLineCount("hello", 0)).toBeGreaterThanOrEqual(1)
    expect(wrappedLineCount("", -5)).toBe(1)
  })
})

describe("textViewport", () => {
  test("short text uses its own line count and does not scroll", () => {
    expect(textViewport("short", 40, 10)).toEqual({ height: 1, scrollable: false })
    expect(textViewport("one\ntwo", 40, 10)).toEqual({ height: 2, scrollable: false })
  })

  test("long text is capped at maxRows and scrolls", () => {
    const text = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join("\n")
    expect(textViewport(text, 40, 5)).toEqual({ height: 5, scrollable: true })
  })

  test("text exactly filling maxRows does not scroll", () => {
    const text = Array.from({ length: 5 }, (_, index) => `line ${index + 1}`).join("\n")
    expect(textViewport(text, 40, 5)).toEqual({ height: 5, scrollable: false })
  })

  test("maxRows is clamped to at least one row", () => {
    expect(textViewport("one\ntwo", 40, 0)).toEqual({ height: 1, scrollable: true })
  })
})
