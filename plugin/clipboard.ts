/**
 * Clipboard copy with no extra dependencies:
 * - Over SSH, use the terminal's OSC 52 support so the text reaches the local
 *   clipboard, not the remote machine's.
 * - Locally, prefer the system clipboard tool for the platform and pass the
 *   text through stdin. `pbcopy` (macOS), `wl-copy` (Wayland),
 *   `xclip`/`xsel` (X11), or `clip.exe` (Windows).
 * - If no system tool succeeds, fall back to OSC 52.
 *
 * Only report success when a helper exits 0 or OSC 52 is accepted by the
 * renderer. OS command spawning lives here; UI stays in approval-dialog.tsx.
 */

import { spawn } from "node:child_process"
import { shortError } from "./errors"

export type ClipboardCommand = {
  readonly command: string
  readonly args: readonly string[]
  readonly label: string
}

export type CommandResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string }

export type ClipboardDeps = {
  readonly platform: string
  readonly env: Readonly<Record<string, string | undefined>>
  readonly run: (command: ClipboardCommand, text: string) => Promise<CommandResult>
  readonly osc52Supported: () => boolean
  readonly copyOsc52: (text: string) => boolean
}

export type CopyOutcome =
  | { readonly ok: true; readonly method: "system" | "osc52" }
  | { readonly ok: false; readonly message: string }

const SSH_VARIABLES = ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"] as const

const CLIPBOARD_COMMAND_TIMEOUT_MS = 5000
const STDERR_LIMIT = 400
const STDERR_EXCERPT = 120

function hasEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): boolean {
  const value = env[name]
  return typeof value === "string" && value.trim() !== ""
}

/** True when OpenCode is running inside an SSH session. */
export function isSshSession(env: Readonly<Record<string, string | undefined>>): boolean {
  return SSH_VARIABLES.some((name) => hasEnv(env, name))
}

/**
 * System clipboard helpers to try on a local session, in preference order.
 * Every command reads the text from stdin; none of them takes text as an
 * argument.
 */
export function systemClipboardCommands(
  platform: string,
  env: Readonly<Record<string, string | undefined>>,
): readonly ClipboardCommand[] {
  if (platform === "darwin") {
    return [{ command: "pbcopy", args: [], label: "pbcopy" }]
  }
  if (platform === "win32") {
    return [{ command: "clip.exe", args: [], label: "clip.exe" }]
  }
  const commands: ClipboardCommand[] = []
  if (hasEnv(env, "WAYLAND_DISPLAY")) {
    commands.push({ command: "wl-copy", args: [], label: "wl-copy" })
  }
  if (hasEnv(env, "DISPLAY")) {
    commands.push(
      { command: "xclip", args: ["-selection", "clipboard"], label: "xclip" },
      { command: "xsel", args: ["--clipboard", "--input"], label: "xsel" },
    )
  }
  return commands
}

function summarizeStderr(stderr: string): string {
  return stderr.replace(/\s+/g, " ").trim().slice(0, STDERR_EXCERPT)
}

/** Run one clipboard helper, passing `text` through stdin. Resolves on exit 0 only. */
export function runClipboardCommand(
  command: ClipboardCommand,
  text: string,
  timeoutMs = CLIPBOARD_COMMAND_TIMEOUT_MS,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command.command, [...command.args], {
        stdio: ["pipe", "ignore", "pipe"],
        windowsHide: true,
      })
    } catch (error) {
      resolve({ ok: false, message: `${command.label}: ${shortError(error)}` })
      return
    }

    let settled = false
    let stderr = ""
    let timer: ReturnType<typeof setTimeout> | undefined

    const finish = (result: CommandResult) => {
      if (settled) return
      settled = true
      if (timer !== undefined) clearTimeout(timer)
      resolve(result)
    }

    timer = setTimeout(() => {
      try {
        child.kill()
      } catch {
        // The helper may have exited between the timeout and kill().
      }
      finish({ ok: false, message: `${command.label} timed out after ${timeoutMs} ms` })
    }, timeoutMs)

    child.on("error", (error) => {
      finish({ ok: false, message: `${command.label}: ${shortError(error)}` })
    })

    child.stderr?.on("data", (chunk: Buffer | string) => {
      if (stderr.length >= STDERR_LIMIT) return
      stderr += chunk.toString()
    })

    child.on("close", (code, signal) => {
      if (code === 0) {
        finish({ ok: true })
        return
      }
      const reason = signal ? `killed by ${signal}` : `exited with code ${code ?? "unknown"}`
      const detail = summarizeStderr(stderr)
      finish({
        ok: false,
        message: `${command.label}: ${detail === "" ? reason : `${reason}: ${detail}`}`,
      })
    })

    // A helper may exit before reading all of stdin (ENOENT or early failure);
    // the outcome comes from 'error' or 'close', not from the stdin error.
    child.stdin?.on("error", () => {})
    child.stdin?.end(text)
  })
}

/**
 * Copy `text` to the clipboard. Tries the platform's system tools on a local
 * session and OSC 52 over SSH or as a last resort. On failure the returned
 * message explains why and never claims the copy succeeded.
 */
export async function copyToClipboard(text: string, deps: ClipboardDeps): Promise<CopyOutcome> {
  const remote = isSshSession(deps.env)
  const failures: string[] = []

  if (!remote) {
    for (const command of systemClipboardCommands(deps.platform, deps.env)) {
      const result = await deps.run(command, text)
      if (result.ok) return { ok: true, method: "system" }
      failures.push(result.message)
    }
  }

  let osc52Problem = "this terminal does not support OSC 52"
  try {
    if (deps.osc52Supported()) {
      if (deps.copyOsc52(text)) return { ok: true, method: "osc52" }
      osc52Problem = "OSC 52 copy failed in this terminal"
    }
  } catch (error) {
    osc52Problem = `OSC 52 copy failed: ${shortError(error)}`
  }

  const details = [...failures, osc52Problem].join("; ")
  return {
    ok: false,
    message: `Copy failed: ${details}. The text stays here — select it manually, or press Esc.`,
  }
}
