/**
 * Step 3 session context: recent messages, session diff, todo list, and
 * AGENTS.md, packed into a bounded reference block. Context is data only: the
 * rewriter prompt tells the model to treat it as information, not
 * instructions.
 *
 * Pure assembly helpers are testable offline; client and filesystem reads are
 * injected or isolated at the edges.
 */

import { existsSync, readFileSync, statSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join, parse, relative, resolve } from "node:path"
import process from "node:process"

export const CONTEXT_TOKEN_BUDGET = 4000
export const CONTEXT_CHARS_PER_TOKEN = 4
export const RECENT_MESSAGE_LIMIT = 6

export type AgentsFile = {
  readonly path: string
  readonly content: string
}

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled"

export type TodoItem = {
  readonly content: string
  readonly status: TodoStatus
}

export type ContextMessage = {
  readonly role: "user" | "assistant"
  readonly text: string
}

export type ContextToolError = {
  readonly message: string
}

export type ContextToolState =
  | { readonly status: "streaming"; readonly input?: string }
  | { readonly status: "running"; readonly input?: unknown; readonly metadata?: unknown }
  | {
      readonly status: "completed"
      readonly input?: unknown
      readonly metadata?: unknown
      readonly content?: readonly unknown[]
    }
  | {
      readonly status: "error"
      readonly input?: unknown
      readonly metadata?: unknown
      readonly content?: readonly unknown[]
      readonly error: ContextToolError
    }

export type ContextAssistantPart =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool"
      readonly name: string
      readonly state: ContextToolState
    }
  | { readonly type: "reasoning" }

/** Structural subset of OpenCode's session message union used for context. */
export type ContextSessionMessage =
  | { readonly type: "user"; readonly text: string }
  | {
      readonly type: "assistant"
      readonly content: readonly ContextAssistantPart[]
      readonly error?: ContextToolError
    }
  | {
      readonly type:
        | "agent-switched"
        | "model-switched"
        | "location-switched"
        | "synthetic"
        | "system"
        | "skill"
        | "shell"
        | "compaction"
        | "idle"
    }

/** Structural subset of OpenCode's `FileDiffInfo` used for context. */
export type ContextDiff = {
  readonly file: string
  readonly patch: string
  readonly additions: number
  readonly deletions: number
  readonly status: "added" | "deleted" | "modified"
  readonly more?: true
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CONTEXT_CHARS_PER_TOKEN)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function truncateText(text: string, maxChars: number): string {
  if (maxChars <= 0) return ""
  if (text.length <= maxChars) return text
  if (maxChars === 1) return "…"
  return `${text.slice(0, maxChars - 1)}…`
}

const TOOL_INPUT_CHARS = 240
const TOOL_ERROR_CHARS = 160

function compactJson(value: unknown, maxChars = TOOL_INPUT_CHARS): string {
  if (value === undefined) return ""
  let text: string
  if (typeof value === "string") {
    text = value
  } else {
    try {
      text = JSON.stringify(value)
    } catch {
      text = String(value)
    }
  }
  if (typeof text !== "string") return ""
  return truncateText(text.replace(/\s+/g, " ").trim(), maxChars)
}

function contentText(content: readonly unknown[] | undefined): string {
  if (!content) return ""
  const texts: string[] = []
  for (const item of content) {
    if (!isRecord(item) || item.type !== "text" || typeof item.text !== "string") continue
    const text = item.text.replace(/\s+/g, " ").trim()
    if (text) texts.push(text)
  }
  return truncateText(texts.join(" "), TOOL_ERROR_CHARS)
}

function formatToolPart(part: Extract<ContextAssistantPart, { type: "tool" }>): string {
  const state = part.state
  const summary = state.status === "streaming" ? "" : compactJson(state.input)
  const line = `[tool ${part.name}]${summary ? ` ${summary}` : ""}`
  if (state.status === "error") {
    const message = compactText(state.error.message, TOOL_ERROR_CHARS)
    return `${line} (failed${message ? `: ${message}` : ""})`
  }
  if (state.status === "completed") {
    const exit = isRecord(state.metadata) ? state.metadata.exit : undefined
    if (typeof exit === "number" && exit !== 0) {
      const output = contentText(state.content)
      return `${line} (exit ${exit}${output ? `: ${output}` : ""})`
    }
    return line
  }
  return `${line} (running)`
}

function compactText(text: string, maxChars: number): string {
  return truncateText(text.replace(/\s+/g, " ").trim(), maxChars)
}

function messageToContext(message: ContextSessionMessage): ContextMessage | undefined {
  if (message.type === "user") {
    const text = message.text.trim()
    return text ? { role: "user", text } : undefined
  }
  if (message.type === "assistant") {
    const parts: string[] = []
    for (const part of message.content) {
      if (part.type === "text") {
        const text = part.text.trim()
        if (text) parts.push(text)
      } else if (part.type === "tool") {
        // Todos have their own section; skip the raw todowrite calls.
        if (part.name === "todowrite") continue
        parts.push(formatToolPart(part))
      }
    }
    const error = message.error ? compactText(message.error.message, TOOL_ERROR_CHARS) : ""
    if (error) parts.push(`[assistant error] ${error}`)
    const text = parts.join("\n").trim()
    return text ? { role: "assistant", text } : undefined
  }
  return undefined
}

/**
 * Pick the last `limit` conversational messages (user and assistant only).
 * Control messages such as agent/model switches and reasoning parts are left
 * out so they do not crowd out useful context.
 */
export function recentContextMessages(
  messages: readonly ContextSessionMessage[],
  limit = RECENT_MESSAGE_LIMIT,
): ContextMessage[] {
  const safeLimit = Math.max(0, Math.floor(limit))
  if (safeLimit === 0) return []
  const result: ContextMessage[] = []
  for (let index = messages.length - 1; index >= 0 && result.length < safeLimit; index -= 1) {
    const message = messages[index]
    if (!message) continue
    const converted = messageToContext(message)
    if (converted) result.push(converted)
  }
  return result.reverse()
}

const TODO_STATUSES: readonly TodoStatus[] = ["pending", "in_progress", "completed", "cancelled"]

function isTodoStatus(value: unknown): value is TodoStatus {
  return typeof value === "string" && (TODO_STATUSES as readonly string[]).includes(value)
}

function parseTodos(value: unknown): TodoItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  const todos: TodoItem[] = []
  for (const item of value) {
    if (!isRecord(item)) continue
    const content = typeof item.content === "string" ? item.content.replace(/\s+/g, " ").trim() : ""
    if (!content || !isTodoStatus(item.status)) continue
    todos.push({ content, status: item.status })
  }
  return todos
}

/**
 * Read the latest completed `todowrite` tool call from the session messages
 * when the experimental todo tool has been used. Returns undefined when no
 * list exists or the latest completed call cleared it.
 */
export function todosFromMessages(messages: readonly ContextSessionMessage[]): TodoItem[] | undefined {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (!message || message.type !== "assistant") continue
    for (let partIndex = message.content.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = message.content[partIndex]
      if (!part || part.type !== "tool" || part.name !== "todowrite") continue
      if (part.state.status !== "completed") continue
      const metadata = isRecord(part.state.metadata) ? part.state.metadata : undefined
      const input = isRecord(part.state.input) ? part.state.input : undefined
      const parsed = parseTodos(metadata?.todos ?? input?.todos)
      if (parsed === undefined) continue
      return parsed.length > 0 ? parsed : undefined
    }
  }
  return undefined
}

function formatTodos(todos: readonly TodoItem[]): string {
  return todos.map((todo) => `- [${todo.status}] ${todo.content}`).join("\n")
}

function formatFileDiffInfo(diff: ContextDiff): string {
  const counts = `+${diff.additions}/-${diff.deletions}`
  return `${diff.status} ${diff.file} (${counts})${diff.more ? " [truncated]" : ""}`
}

function diffSectionBlocks(diff: readonly ContextDiff[]): string[] {
  const summary = diff.map((entry) => formatFileDiffInfo(entry)).join("\n")
  const patches: string[] = []
  for (const entry of diff) {
    const patch = entry.patch.trim()
    if (!patch) continue
    patches.push(`${formatFileDiffInfo(entry)}\n${patch}`)
  }
  return [summary, ...patches]
}

function formatAgentsFile(file: AgentsFile): string {
  return `From ${file.path}:\n${file.content.trim()}`
}

type SectionKind = "messages" | "diff" | "todos" | "agents"

type Section = {
  readonly kind: SectionKind
  readonly title: string
  readonly weight: number
  readonly blocks: readonly string[]
}

const SECTION_WEIGHTS: Record<SectionKind, number> = {
  messages: 0.35,
  diff: 0.3,
  todos: 0.1,
  agents: 0.25,
}

const BLOCK_SEPARATOR = "\n\n"
const SECTION_SEPARATOR = "\n\n"

function joinBlocks(blocks: readonly string[]): string {
  return blocks.join(BLOCK_SEPARATOR)
}

function sectionBodySize(blocks: readonly string[]): number {
  if (blocks.length === 0) return 0
  let total = 0
  for (const block of blocks) total += block.length
  return total + BLOCK_SEPARATOR.length * (blocks.length - 1)
}

function sectionHeader(title: string): string {
  return `### ${title}\n`
}

/**
 * Split a character budget across sections in proportion to their weights,
 * letting sections that need less than their share keep their full size and
 * redistributing the rest to the larger ones.
 */
function allocateBudget(sizes: readonly number[], weights: readonly number[], budget: number): number[] {
  const allocation = sizes.map(() => 0)
  let remaining = Math.max(0, Math.floor(budget))
  let active = sizes
    .map((size, index) => (size > 0 && (weights[index] ?? 0) > 0 ? index : -1))
    .filter((index) => index >= 0)
  while (remaining > 0 && active.length > 0) {
    const totalWeight = active.reduce((sum, index) => sum + (weights[index] ?? 0), 0)
    if (totalWeight <= 0) break
    let granted = 0
    const nextActive: number[] = []
    for (const index of active) {
      const size = sizes[index] ?? 0
      const current = allocation[index] ?? 0
      const share = Math.floor((remaining * (weights[index] ?? 0)) / totalWeight)
      const add = Math.min(size - current, share)
      allocation[index] = current + add
      granted += add
      if ((allocation[index] ?? 0) < size) nextActive.push(index)
    }
    remaining -= granted
    if (granted === 0) {
      // Less budget left than needed for whole proportional shares: give out
      // one character at a time in section order until the remainder is used.
      for (const index of nextActive) {
        if (remaining <= 0) break
        const current = allocation[index] ?? 0
        if (current < (sizes[index] ?? 0)) {
          allocation[index] = current + 1
          remaining -= 1
        }
      }
      active = nextActive.filter((index) => (allocation[index] ?? 0) < (sizes[index] ?? 0))
      continue
    }
    active = nextActive
  }
  return allocation
}

/** Keep the newest blocks (messages and closer AGENTS.md files). */
function trimKeepSuffix(blocks: readonly string[], limit: number): string {
  if (limit <= 0 || blocks.length === 0) return ""
  const kept: string[] = []
  let used = 0
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index] ?? ""
    const separator = kept.length > 0 ? BLOCK_SEPARATOR.length : 0
    if (used + separator + block.length <= limit) {
      kept.unshift(block)
      used += separator + block.length
    } else {
      if (kept.length === 0) {
        const truncated = truncateText(block, limit)
        if (truncated) kept.unshift(truncated)
      }
      break
    }
  }
  return kept.join(BLOCK_SEPARATOR)
}

/** Keep the leading blocks (diff summary before patches). */
function trimKeepPrefix(blocks: readonly string[], limit: number): string {
  if (limit <= 0 || blocks.length === 0) return ""
  const kept: string[] = []
  let used = 0
  for (const block of blocks) {
    const separator = kept.length > 0 ? BLOCK_SEPARATOR.length : 0
    if (used + separator + block.length <= limit) {
      kept.push(block)
      used += separator + block.length
    } else {
      if (kept.length === 0) {
        const truncated = truncateText(block, limit)
        if (truncated) kept.push(truncated)
      }
      break
    }
  }
  return kept.join(BLOCK_SEPARATOR)
}

function trimSection(section: Section, limit: number): string {
  switch (section.kind) {
    case "messages":
    case "agents":
      return trimKeepSuffix(section.blocks, limit)
    case "diff":
      return trimKeepPrefix(section.blocks, limit)
    case "todos":
      return truncateText(joinBlocks(section.blocks), limit)
  }
}

export type SessionContextSources = {
  readonly messages?: readonly ContextSessionMessage[]
  readonly diff?: readonly ContextDiff[]
  readonly agentsFiles?: readonly AgentsFile[]
  readonly tokenBudget?: number
}

function normalizeTokenBudget(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return CONTEXT_TOKEN_BUDGET
  return Math.max(1, Math.floor(value))
}

/**
 * Build the labeled context block sent alongside the draft. Empty sources are
 * omitted. The result is capped at roughly `tokenBudget` tokens (4 chars per
 * token); older messages and farther AGENTS.md files are dropped first.
 */
export function buildSessionContext(sources: SessionContextSources): string {
  const tokenBudget = normalizeTokenBudget(sources.tokenBudget)
  const budgetChars = tokenBudget * CONTEXT_CHARS_PER_TOKEN
  const sections: Section[] = []
  const messages = sources.messages ?? []

  const recent = recentContextMessages(messages)
  if (recent.length > 0) {
    sections.push({
      kind: "messages",
      title: "Recent messages",
      weight: SECTION_WEIGHTS.messages,
      blocks: recent.map((message) => `${message.role === "user" ? "User" : "Assistant"}:\n${message.text}`),
    })
  }

  const diff = sources.diff ?? []
  if (diff.length > 0) {
    sections.push({
      kind: "diff",
      title: "Session diff",
      weight: SECTION_WEIGHTS.diff,
      blocks: diffSectionBlocks(diff),
    })
  }

  const todos = todosFromMessages(messages)
  if (todos && todos.length > 0) {
    sections.push({
      kind: "todos",
      title: "Todo list",
      weight: SECTION_WEIGHTS.todos,
      blocks: [formatTodos(todos)],
    })
  }

  const agentsFiles = sources.agentsFiles ?? []
  if (agentsFiles.length > 0) {
    sections.push({
      kind: "agents",
      title: "AGENTS.md",
      weight: SECTION_WEIGHTS.agents,
      blocks: agentsFiles.map(formatAgentsFile),
    })
  }

  if (sections.length === 0) return ""

  const headers = sections.map((section) => sectionHeader(section.title))
  const overhead =
    headers.reduce((sum, header) => sum + header.length, 0) + SECTION_SEPARATOR.length * (sections.length - 1)
  if (overhead >= budgetChars) return ""

  const sizes = sections.map((section) => sectionBodySize(section.blocks))
  const weights = sections.map((section) => section.weight)
  const allocations = allocateBudget(sizes, weights, budgetChars - overhead)

  const rendered: string[] = []
  for (let index = 0; index < sections.length; index += 1) {
    const section = sections[index]
    const allocation = allocations[index] ?? 0
    if (!section || allocation <= 0) continue
    const body = trimSection(section, allocation)
    if (!body) continue
    rendered.push(`${headers[index] ?? sectionHeader(section.title)}${body}`)
  }
  return rendered.join(SECTION_SEPARATOR)
}

export type CollectContextInput = {
  readonly sessionID?: string
  readonly directory?: string
  readonly tokenBudget?: number
  readonly signal?: AbortSignal
  readonly fetchMessages: (sessionID: string) => Promise<readonly ContextSessionMessage[]>
  readonly fetchDiff: (sessionID: string) => Promise<readonly ContextDiff[]>
  readonly loadAgentsFiles: (directory: string | undefined) => readonly AgentsFile[]
}

async function settled<T>(load: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await load()
  } catch {
    return fallback
  }
}

/** Resolve with undefined as soon as the signal aborts, even if a fetch hangs. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T | undefined> {
  if (!signal) return promise
  if (signal.aborted) return Promise.resolve(undefined)
  return new Promise<T | undefined>((resolve) => {
    const onAbort = () => resolve(undefined)
    signal.addEventListener("abort", onAbort, { once: true })
    void promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      () => {
        signal.removeEventListener("abort", onAbort)
        resolve(undefined)
      },
    )
  })
}

/**
 * Best-effort collection for the TUI. A failed message/diff request or file
 * read omits that source instead of failing the rewrite. An aborted signal
 * returns no context promptly so the rewrite is treated as cancelled.
 */
export async function collectSessionContext(input: CollectContextInput): Promise<string> {
  if (input.signal?.aborted) return ""
  let agentsFiles: readonly AgentsFile[] = []
  try {
    agentsFiles = input.loadAgentsFiles(input.directory)
  } catch {
    agentsFiles = []
  }
  const sessionID = input.sessionID
  if (!sessionID) {
    if (input.signal?.aborted) return ""
    return buildSessionContext({ agentsFiles, tokenBudget: input.tokenBudget })
  }
  const loaded = await abortable(
    Promise.all([
      settled<readonly ContextSessionMessage[]>(() => input.fetchMessages(sessionID), []),
      settled<readonly ContextDiff[]>(() => input.fetchDiff(sessionID), []),
    ]),
    input.signal,
  )
  if (!loaded || input.signal?.aborted) return ""
  const [messages, diff] = loaded
  return buildSessionContext({ messages, diff, agentsFiles, tokenBudget: input.tokenBudget })
}

export function opencodeConfigDirectory(
  env: Readonly<Record<string, string | undefined>>,
  homeDirectory: string,
): string {
  const explicit = env.OPENCODE_CONFIG_DIR?.trim()
  if (explicit) return resolve(explicit)
  const xdg = env.XDG_CONFIG_HOME?.trim()
  const base = xdg ? resolve(homeDirectory, xdg) : join(homeDirectory, ".config")
  return join(base, "opencode")
}

export type AgentsPathInput = {
  readonly startDirectory?: string
  readonly homeDirectory: string
  readonly configDirectory: string
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}

/**
 * Candidate AGENTS.md paths in loading order: the global config file first,
 * then project ancestors from farthest to nearest. Trimming keeps the nearest
 * files and drops global/farther ones first.
 */
export function agentsFileCandidates(input: AgentsPathInput): string[] {
  const candidates: string[] = [resolve(input.configDirectory, "AGENTS.md")]
  const startDirectory = input.startDirectory?.trim()
  if (!startDirectory) return candidates
  const start = resolve(startDirectory)
  const home = resolve(input.homeDirectory)
  const stop = isInside(home, start) ? home : parse(start).root
  const directories: string[] = []
  let current = start
  for (let depth = 0; depth < 1000; depth += 1) {
    directories.push(current)
    if (current === stop) break
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  for (const directory of directories.reverse()) {
    const candidate = join(directory, "AGENTS.md")
    if (!candidates.includes(candidate)) candidates.push(candidate)
  }
  return candidates
}

export type ReadAgentsFilesInput = AgentsPathInput & {
  readonly readTextFile?: (path: string) => string | undefined
}

function readTextFileIfPresent(path: string): string | undefined {
  try {
    if (!existsSync(path)) return undefined
    if (!statSync(path).isFile()) return undefined
    return readFileSync(path, "utf8")
  } catch {
    return undefined
  }
}

export function readAgentsFiles(input: ReadAgentsFilesInput): AgentsFile[] {
  const read = input.readTextFile ?? readTextFileIfPresent
  const files: AgentsFile[] = []
  for (const path of agentsFileCandidates(input)) {
    let content: string | undefined
    try {
      content = read(path)
    } catch {
      content = undefined
    }
    const trimmed = content?.trim()
    if (trimmed) files.push({ path, content: trimmed })
  }
  return files
}

/** Read local AGENTS.md files for the current TUI directory. */
export function loadLocalAgentsFiles(startDirectory: string | undefined): AgentsFile[] {
  const homeDirectory = homedir()
  return readAgentsFiles({
    startDirectory,
    homeDirectory,
    configDirectory: opencodeConfigDirectory(process.env, homeDirectory),
  })
}
