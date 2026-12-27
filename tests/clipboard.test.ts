import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  copyToClipboard,
  isSshSession,
  runClipboardCommand,
  systemClipboardCommands,
  type ClipboardCommand,
  type ClipboardDeps,
  type CommandResult,
} from "../plugin/clipboard"

const NO_SSH: Readonly<Record<string, string | undefined>> = {}
const SSH_ENV: Readonly<Record<string, string | undefined>> = {
  SSH_CONNECTION: "203.0.113.10 51234 203.0.113.20 22",
}

function recorder(results: Readonly<Record<string, CommandResult | Error>> = {}) {
  const calls: { command: ClipboardCommand; text: string }[] = []
  const run = async (command: ClipboardCommand, text: string): Promise<CommandResult> => {
    calls.push({ command, text })
    const result = results[command.command] ?? { ok: true }
    if (result instanceof Error) throw result
    return result
  }
  return { calls, run }
}

type HarnessOptions = {
  readonly platform?: string
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly results?: Readonly<Record<string, CommandResult | Error>>
  readonly osc52Supported?: boolean
  readonly osc52Works?: boolean
  readonly osc52Error?: Error
}

function harness(options: HarnessOptions = {}) {
  const runner = recorder(options.results)
  const osc52Texts: string[] = []
  let osc52SupportChecks = 0
  const deps: ClipboardDeps = {
    platform: options.platform ?? "darwin",
    env: options.env ?? NO_SSH,
    run: runner.run,
    osc52Supported: () => {
      osc52SupportChecks += 1
      return options.osc52Supported ?? false
    },
    copyOsc52: (text) => {
      osc52Texts.push(text)
      if (options.osc52Error) throw options.osc52Error
      return options.osc52Works ?? true
    },
  }
  return {
    deps,
    calls: runner.calls,
    osc52Texts,
    osc52SupportChecks: () => osc52SupportChecks,
  }
}

describe("isSshSession", () => {
  test("no SSH variables means local", () => {
    expect(isSshSession({})).toBe(false)
    expect(isSshSession({ TERM: "xterm-256color", DISPLAY: ":0" })).toBe(false)
  })

  test("blank SSH variables do not count", () => {
    expect(isSshSession({ SSH_CONNECTION: "", SSH_CLIENT: "   ", SSH_TTY: "" })).toBe(false)
  })

  test("any standard SSH variable marks the session as remote", () => {
    expect(isSshSession({ SSH_CONNECTION: "203.0.113.10 51234 203.0.113.20 22" })).toBe(true)
    expect(isSshSession({ SSH_CLIENT: "203.0.113.10 51234 22" })).toBe(true)
    expect(isSshSession({ SSH_TTY: "/dev/pts/1" })).toBe(true)
  })
})

describe("systemClipboardCommands", () => {
  test("macOS uses pbcopy", () => {
    expect(systemClipboardCommands("darwin", {})).toEqual([
      { command: "pbcopy", args: [], label: "pbcopy" },
    ])
  })

  test("Windows uses clip.exe", () => {
    expect(systemClipboardCommands("win32", {})).toEqual([
      { command: "clip.exe", args: [], label: "clip.exe" },
    ])
  })

  test("Linux with no display has no system command", () => {
    expect(systemClipboardCommands("linux", {})).toEqual([])
  })

  test("Linux on Wayland uses wl-copy", () => {
    expect(systemClipboardCommands("linux", { WAYLAND_DISPLAY: "wayland-0" })).toEqual([
      { command: "wl-copy", args: [], label: "wl-copy" },
    ])
  })

  test("Linux on X11 tries xclip then xsel", () => {
    expect(systemClipboardCommands("linux", { DISPLAY: ":0" })).toEqual([
      { command: "xclip", args: ["-selection", "clipboard"], label: "xclip" },
      { command: "xsel", args: ["--clipboard", "--input"], label: "xsel" },
    ])
  })

  test("Wayland with XWayland prefers wl-copy, then xclip and xsel", () => {
    const commands = systemClipboardCommands("linux", { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" })
    expect(commands.map((command) => command.label)).toEqual(["wl-copy", "xclip", "xsel"])
  })

  test("no command takes the copied text as an argument", () => {
    for (const command of [
      ...systemClipboardCommands("darwin", {}),
      ...systemClipboardCommands("win32", {}),
      ...systemClipboardCommands("linux", { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" }),
    ]) {
      expect(command.args.join(" ")).not.toContain("HELLO")
    }
  })
})

describe("copyToClipboard", () => {
  test("local macOS copies through pbcopy with the text on stdin", async () => {
    const h = harness({ platform: "darwin", env: NO_SSH })
    const text = "FIX THE FLAKY TEST\nwith two lines"
    const outcome = await copyToClipboard(text, h.deps)
    expect(outcome).toEqual({ ok: true, method: "system" })
    expect(h.calls).toHaveLength(1)
    expect(h.calls[0]?.command).toEqual({ command: "pbcopy", args: [], label: "pbcopy" })
    expect(h.calls[0]?.text).toBe(text)
    expect(h.osc52SupportChecks()).toBe(0)
    expect(h.osc52Texts).toEqual([])
  })

  test("falls back to OSC 52 when the system tool fails", async () => {
    const h = harness({
      results: { pbcopy: { ok: false, message: "pbcopy: exited with code 1" } },
      osc52Supported: true,
      osc52Works: true,
    })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome).toEqual({ ok: true, method: "osc52" })
    expect(h.calls.map((call) => call.command.label)).toEqual(["pbcopy"])
    expect(h.osc52Texts).toEqual(["HELLO"])
  })

  test("fails without claiming success when no method works", async () => {
    const h = harness({
      results: { pbcopy: { ok: false, message: "pbcopy: exited with code 1" } },
    })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.message).toContain("Copy failed:")
    expect(outcome.message).toContain("pbcopy: exited with code 1")
    expect(outcome.message).toContain("does not support OSC 52")
    expect(outcome.message).toContain("The text stays here")
    expect(outcome.message).not.toContain("Copied")
  })

  test("reports when OSC 52 is supported but refuses the copy", async () => {
    const h = harness({
      results: { pbcopy: { ok: false, message: "pbcopy: missing" } },
      osc52Supported: true,
      osc52Works: false,
    })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(h.osc52Texts).toEqual(["HELLO"])
    expect(outcome.message).toContain("OSC 52 copy failed in this terminal")
  })

  test("Linux tries wl-copy, xclip, then xsel until one succeeds", async () => {
    const h = harness({
      platform: "linux",
      env: { WAYLAND_DISPLAY: "wayland-0", DISPLAY: ":0" },
      results: {
        "wl-copy": { ok: false, message: "wl-copy: exited with code 1" },
        xclip: { ok: false, message: "xclip: exited with code 1" },
        xsel: { ok: true },
      },
      osc52Supported: true,
    })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome).toEqual({ ok: true, method: "system" })
    expect(h.calls.map((call) => call.command.label)).toEqual(["wl-copy", "xclip", "xsel"])
    expect(h.calls.every((call) => call.text === "HELLO")).toBe(true)
    expect(h.osc52SupportChecks()).toBe(0)
  })

  test("Linux X11 accepts xclip without trying xsel", async () => {
    const h = harness({
      platform: "linux",
      env: { DISPLAY: ":0" },
      results: { xclip: { ok: true } },
    })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome).toEqual({ ok: true, method: "system" })
    expect(h.calls.map((call) => call.command.label)).toEqual(["xclip"])
  })

  test("over SSH only OSC 52 is tried, never local helpers", async () => {
    const h = harness({ platform: "darwin", env: SSH_ENV, osc52Supported: true })
    const outcome = await copyToClipboard("OVER SSH", h.deps)
    expect(outcome).toEqual({ ok: true, method: "osc52" })
    expect(h.calls).toEqual([])
    expect(h.osc52Texts).toEqual(["OVER SSH"])
  })

  test("over SSH without OSC 52 fails cleanly without local helpers", async () => {
    const h = harness({
      platform: "linux",
      env: { ...SSH_ENV, DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0" },
      osc52Supported: false,
    })
    const outcome = await copyToClipboard("OVER SSH", h.deps)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(h.calls).toEqual([])
    expect(h.osc52Texts).toEqual([])
    expect(outcome.message).toContain("does not support OSC 52")
  })

  test("OSC 52 exceptions are reported as a failed copy", async () => {
    const h = harness({
      results: { pbcopy: { ok: false, message: "pbcopy: missing" } },
      osc52Supported: true,
      osc52Error: new Error("terminal rejected OSC 52"),
    })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.message).toContain("terminal rejected OSC 52")
  })

  test("Linux with no display and no OSC 52 fails without running commands", async () => {
    const h = harness({ platform: "linux", env: {} })
    const outcome = await copyToClipboard("HELLO", h.deps)
    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(h.calls).toEqual([])
    expect(outcome.message).toContain("does not support OSC 52")
  })
})

describe("runClipboardCommand", () => {
  test.skipIf(process.platform === "win32")("passes text through stdin and succeeds on exit 0", async () => {
    const dir = mkdtempSync(join(tmpdir(), "enhancer-clipboard-"))
    const file = join(dir, "out.txt")
    try {
      const command: ClipboardCommand = {
        command: "sh",
        args: ["-c", 'cat > "$1"', "sh", file],
        label: "test-helper",
      }
      const text = "line one\nline two\nunicode: café ✓\n"
      const result = await runClipboardCommand(command, text)
      expect(result).toEqual({ ok: true })
      expect(readFileSync(file, "utf8")).toBe(text)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test.skipIf(process.platform === "win32")("reports a non-zero exit with stderr", async () => {
    const command: ClipboardCommand = {
      command: "sh",
      args: ["-c", "printf 'clipboard denied\\n' >&2; exit 3"],
      label: "fake-helper",
    }
    const result = await runClipboardCommand(command, "HELLO")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain("fake-helper")
    expect(result.message).toContain("exited with code 3")
    expect(result.message).toContain("clipboard denied")
  })

  test("reports a missing helper instead of throwing", async () => {
    const command: ClipboardCommand = {
      command: "enhancer-no-such-clipboard-tool",
      args: [],
      label: "missing-helper",
    }
    const result = await runClipboardCommand(command, "HELLO")
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain("missing-helper")
  })

  test.skipIf(process.platform === "win32")("kills a helper that does not exit", async () => {
    const command: ClipboardCommand = {
      command: "sh",
      args: ["-c", "exec sleep 5"],
      label: "slow-helper",
    }
    const started = Date.now()
    const result = await runClipboardCommand(command, "HELLO", 60)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.message).toContain("slow-helper timed out")
    expect(Date.now() - started).toBeLessThan(2000)
  })
})
