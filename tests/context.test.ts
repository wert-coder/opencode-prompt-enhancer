import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"
import {
  agentsFileCandidates,
  buildSessionContext,
  collectSessionContext,
  CONTEXT_CHARS_PER_TOKEN,
  CONTEXT_TOKEN_BUDGET,
  estimateTokens,
  opencodeConfigDirectory,
  readAgentsFiles,
  recentContextMessages,
  todosFromMessages,
  type AgentsFile,
  type ContextAssistantPart,
  type ContextDiff,
  type ContextSessionMessage,
  type ContextToolState,
} from "../plugin/context"

function assistantTool(name: string, state: ContextToolState): ContextSessionMessage {
  return { type: "assistant", content: [{ type: "tool", name, state }] }
}

function todoPart(
  todos: unknown,
  options: { status?: ContextToolState["status"]; metadata?: boolean } = {},
): ContextAssistantPart {
  const status = options.status ?? "completed"
  const state: ContextToolState =
    status === "error"
      ? { status, input: { todos }, error: { message: "todo update failed" } }
      : status === "streaming"
        ? { status, input: JSON.stringify({ todos }) }
        : status === "completed"
          ? { status, input: { todos }, ...(options.metadata === false ? {} : { metadata: { todos } }) }
          : { status, input: { todos }, metadata: { todos } }
  return { type: "tool", name: "todowrite", state }
}

function todoCall(
  todos: unknown,
  options: { status?: ContextToolState["status"]; metadata?: boolean } = {},
): ContextSessionMessage {
  return { type: "assistant", content: [todoPart(todos, options)] }
}

function user(text: string): ContextSessionMessage {
  return { type: "user", text }
}

function assistant(text: string): ContextSessionMessage {
  return { type: "assistant", content: [{ type: "text", text }] }
}

describe("recentContextMessages", () => {
  test("keeps the last six conversational messages and skips control content", () => {
    const messages: ContextSessionMessage[] = [
      user("old user"),
      assistant("old assistant"),
      assistant(""),
      { type: "assistant", content: [{ type: "reasoning" }] },
      user("m3"),
      assistant("m4"),
      { type: "agent-switched" },
      { type: "system" },
      { type: "compaction" },
      user("m5"),
      assistant("m6"),
      { type: "idle" },
      user("  m7  "),
      assistant("m8"),
      user("   "),
    ]
    expect(recentContextMessages(messages)).toEqual([
      { role: "user", text: "m3" },
      { role: "assistant", text: "m4" },
      { role: "user", text: "m5" },
      { role: "assistant", text: "m6" },
      { role: "user", text: "m7" },
      { role: "assistant", text: "m8" },
    ])
  })

  test("honors a custom limit and handles a zero limit", () => {
    const messages = [user("one"), assistant("two"), user("three")]
    expect(recentContextMessages(messages, 2)).toEqual([
      { role: "assistant", text: "two" },
      { role: "user", text: "three" },
    ])
    expect(recentContextMessages(messages, 0)).toEqual([])
    expect(recentContextMessages(messages, -3)).toEqual([])
  })

  test("compacts assistant text and tool calls, omitting reasoning and todowrite", () => {
    const messages: ContextSessionMessage[] = [
      {
        type: "assistant",
        content: [
          { type: "reasoning" },
          { type: "text", text: "Checking files" },
          { type: "tool", name: "read", state: { status: "completed", input: { filePath: "src/app.ts" } } },
          {
            type: "tool",
            name: "bash",
            state: {
              status: "error",
              input: { command: "bun test" },
              error: { message: "Exit code 1\nTest failed" },
            },
          },
          { type: "tool", name: "edit", state: { status: "running", input: { filePath: "src/app.ts" } } },
          { type: "tool", name: "grep", state: { status: "streaming", input: "partial" } },
          todoPart([{ content: "Run tests", status: "pending" }]),
        ],
      },
    ]
    expect(recentContextMessages(messages)).toEqual([
      {
        role: "assistant",
        text: [
          "Checking files",
          '[tool read] {"filePath":"src/app.ts"}',
          '[tool bash] {"command":"bun test"} (failed: Exit code 1 Test failed)',
          '[tool edit] {"filePath":"src/app.ts"} (running)',
          "[tool grep] (running)",
        ].join("\n"),
      },
    ])
  })

  test("surfaces failed completed tools and assistant errors in compact form", () => {
    const messages: ContextSessionMessage[] = [
      {
        type: "assistant",
        error: { message: "Provider stopped\nunexpectedly" },
        content: [
          {
            type: "tool",
            name: "shell",
            state: {
              status: "completed",
              input: { command: "bun test" },
              metadata: { exit: 1, status: "completed" },
              content: [{ type: "text", text: "1 test failed\n  in src/retry.test.ts" }],
            },
          },
          {
            type: "tool",
            name: "shell",
            state: {
              status: "completed",
              input: { command: "bun run typecheck" },
              metadata: { exit: 0, status: "completed" },
              content: [{ type: "text", text: "ok" }],
            },
          },
        ],
      },
    ]
    expect(recentContextMessages(messages)).toEqual([
      {
        role: "assistant",
        text: [
          '[tool shell] {"command":"bun test"} (exit 1: 1 test failed in src/retry.test.ts)',
          '[tool shell] {"command":"bun run typecheck"}',
          "[assistant error] Provider stopped unexpectedly",
        ].join("\n"),
      },
    ])
  })

  test("bounds long tool inputs and error messages", () => {
    const longInput = "x".repeat(1000)
    const longError = "e".repeat(1000)
    const messages: ContextSessionMessage[] = [
      {
        type: "assistant",
        content: [
          { type: "tool", name: "read", state: { status: "completed", input: { filePath: longInput } } },
          {
            type: "tool",
            name: "bash",
            state: { status: "error", input: { command: "test" }, error: { message: longError } },
          },
        ],
      },
    ]
    const [message] = recentContextMessages(messages)
    expect(message).toBeDefined()
    const lines = message?.text.split("\n") ?? []
    expect(lines[0]).toStartWith("[tool read] ")
    expect(lines[0]).toEndWith("…")
    expect(lines[0]?.length).toBeLessThanOrEqual("[tool read] ".length + 240)
    expect(lines[1]).toContain("(failed: ")
    expect(lines[1]).toEndWith("…)")
    expect(lines[1]?.length).toBeLessThanOrEqual('[tool bash] {"command":"test"} (failed: '.length + 160 + 1)
  })
})

describe("todosFromMessages", () => {
  test("uses the latest completed todowrite call, ignoring later incomplete ones", () => {
    const messages: ContextSessionMessage[] = [
      todoCall([{ content: "First", status: "completed" }]),
      todoCall([{ content: "Second", status: "in_progress" }], { metadata: false }),
      todoCall([{ content: "Running", status: "pending" }], { status: "running" }),
      todoCall([{ content: "Errored", status: "pending" }], { status: "error" }),
      todoCall([{ content: "Streaming", status: "pending" }], { status: "streaming" }),
    ]
    expect(todosFromMessages(messages)).toEqual([{ content: "Second", status: "in_progress" }])
  })

  test("returns undefined when the latest completed call cleared the list", () => {
    const messages: ContextSessionMessage[] = [
      todoCall([{ content: "Old", status: "pending" }]),
      todoCall([]),
    ]
    expect(todosFromMessages(messages)).toBeUndefined()
  })

  test("skips invalid items and collapses whitespace", () => {
    const messages: ContextSessionMessage[] = [
      todoCall([
        { content: "  Fix\n  retry  ", status: "in_progress" },
        { content: "", status: "pending" },
        { content: "Bad status", status: "unknown" },
        "not an object",
      ]),
    ]
    expect(todosFromMessages(messages)).toEqual([{ content: "Fix retry", status: "in_progress" }])
  })

  test("returns undefined when no todo call exists", () => {
    expect(todosFromMessages([user("hello"), assistant("hi")])).toBeUndefined()
    expect(
      todosFromMessages([assistantTool("read", { status: "completed", input: { filePath: "a.ts" } })]),
    ).toBeUndefined()
  })
})

describe("buildSessionContext", () => {
  test("returns an empty string when there are no context sources", () => {
    expect(buildSessionContext({})).toBe("")
    expect(buildSessionContext({ messages: [], diff: [], agentsFiles: [] })).toBe("")
  })

  test("formats labeled sections for messages, diff, todo list, and AGENTS.md", () => {
    const messages: ContextSessionMessage[] = [
      user("Look at src/retry.ts"),
      assistant("The retry loop ignores 429 responses."),
      user("Fix that error"),
      todoCall([
        { content: "Patch retry policy", status: "in_progress" },
        { content: "Run tests", status: "pending" },
      ]),
    ]
    const diff: ContextDiff[] = [
      {
        file: "src/retry.ts",
        patch: "@@ -1 +1 @@\n-old\n+new",
        additions: 1,
        deletions: 1,
        status: "modified",
      },
      { file: "src/new.ts", patch: "", additions: 3, deletions: 0, status: "added", more: true },
    ]
    const agentsFiles: AgentsFile[] = [
      { path: "/path/to/config/opencode/AGENTS.md", content: "Global rule." },
      { path: "/path/to/repo/AGENTS.md", content: "Repo rule." },
    ]

    const context = buildSessionContext({ messages, diff, agentsFiles })

    expect(context).toContain("### Recent messages\nUser:\nLook at src/retry.ts")
    expect(context).toContain("Assistant:\nThe retry loop ignores 429 responses.")
    expect(context).toContain("User:\nFix that error")
    expect(context).not.toContain("todowrite")
    expect(context).toContain(
      "### Session diff\nmodified src/retry.ts (+1/-1)\nadded src/new.ts (+3/-0) [truncated]",
    )
    expect(context).toContain("modified src/retry.ts (+1/-1)\n@@ -1 +1 @@\n-old\n+new")
    expect(context).toContain(
      "### Todo list\n- [in_progress] Patch retry policy\n- [pending] Run tests",
    )
    expect(context).toContain("### AGENTS.md\nFrom /path/to/config/opencode/AGENTS.md:\nGlobal rule.")
    expect(context).toContain("From /path/to/repo/AGENTS.md:\nRepo rule.")

    const order = [
      "### Recent messages",
      "### Session diff",
      "### Todo list",
      "### AGENTS.md",
    ].map((heading) => context.indexOf(heading))
    expect(order.every((index) => index >= 0)).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
  })

  test("keeps the newest messages and nearest AGENTS.md files within the token budget", () => {
    const messages: ContextSessionMessage[] = []
    for (let index = 1; index <= 6; index += 1) {
      messages.push({
        type: "assistant",
        content: [{ type: "text", text: `MESSAGE_${index}_START ${"m".repeat(5000)}` }],
      })
    }
    messages.push(todoCall([{ content: "Keep the todo list", status: "pending" }]))
    const diff: ContextDiff[] = [
      {
        file: "src/a.ts",
        patch: "DIFF_A_MARKER\n" + "a".repeat(100),
        additions: 1,
        deletions: 0,
        status: "modified",
      },
      {
        file: "src/b.ts",
        patch: "DIFF_B_MARKER\n" + "b".repeat(30000),
        additions: 2,
        deletions: 1,
        status: "modified",
      },
    ]
    const agentsFiles: AgentsFile[] = [
      { path: "/path/to/global/AGENTS.md", content: `GLOBAL_AGENTS_MARKER ${"g".repeat(5000)}` },
      {
        path: "/path/to/repo/AGENTS.md",
        content: `NEAREST_AGENTS_MARKER ${"r".repeat(5000)}`,
      },
    ]

    const context = buildSessionContext({ messages, diff, agentsFiles })

    expect(context.length).toBeLessThanOrEqual(CONTEXT_TOKEN_BUDGET * CONTEXT_CHARS_PER_TOKEN)
    expect(estimateTokens(context)).toBeLessThanOrEqual(CONTEXT_TOKEN_BUDGET)
    expect(context).toContain("MESSAGE_6_START")
    expect(context).not.toContain("MESSAGE_5_START")
    expect(context).not.toContain("MESSAGE_1_START")
    expect(context).toContain("DIFF_A_MARKER")
    expect(context).not.toContain("DIFF_B_MARKER")
    expect(context).toContain("modified src/a.ts (+1/-0)")
    expect(context).toContain("modified src/b.ts (+2/-1)")
    expect(context).toContain("- [pending] Keep the todo list")
    expect(context).toContain("NEAREST_AGENTS_MARKER")
    expect(context).not.toContain("GLOBAL_AGENTS_MARKER")
  })

  test("respects a custom token budget and omits content when the budget cannot fit headers", () => {
    const messages = [user(`OLDER ${"o".repeat(2000)}`), user(`NEWER ${"n".repeat(2000)}`)]
    const context = buildSessionContext({ messages, tokenBudget: 200 })
    expect(context.length).toBeLessThanOrEqual(200 * CONTEXT_CHARS_PER_TOKEN)
    expect(context).toContain("NEWER")
    expect(context).not.toContain("OLDER")

    expect(buildSessionContext({ messages, tokenBudget: 1 })).toBe("")
    expect(buildSessionContext({ messages, tokenBudget: 0 })).toBe("")
    expect(buildSessionContext({ messages, tokenBudget: Number.NaN }).length).toBeGreaterThan(0)
  })
})

describe("collectSessionContext", () => {
  test("fetches messages and diff for a session and loads AGENTS.md for its directory", async () => {
    const calls: Array<[string, string | undefined]> = []
    const messages: ContextSessionMessage[] = [
      user("Fix the failing test"),
      todoCall([{ content: "Inspect failures", status: "in_progress" }]),
    ]
    const diff: ContextDiff[] = [
      { file: "src/app.ts", patch: "+fixed", additions: 1, deletions: 0, status: "modified" },
    ]
    const agentsFiles: AgentsFile[] = [{ path: "/path/to/repo/AGENTS.md", content: "Run tests." }]

    const context = await collectSessionContext({
      sessionID: "ses_test",
      directory: "/path/to/repo",
      fetchMessages: async (sessionID) => {
        calls.push(["messages", sessionID])
        return messages
      },
      fetchDiff: async (sessionID) => {
        calls.push(["diff", sessionID])
        return diff
      },
      loadAgentsFiles: (directory) => {
        calls.push(["agents", directory])
        return agentsFiles
      },
    })

    expect(calls).toContainEqual(["messages", "ses_test"])
    expect(calls).toContainEqual(["diff", "ses_test"])
    expect(calls).toContainEqual(["agents", "/path/to/repo"])
    expect(context).toContain("### Recent messages")
    expect(context).toContain("### Session diff")
    expect(context).toContain("### Todo list")
    expect(context).toContain("### AGENTS.md")
  })

  test("uses only AGENTS.md on the home screen", async () => {
    let fetched = false
    const context = await collectSessionContext({
      directory: "/path/to/repo",
      fetchMessages: async () => {
        fetched = true
        return [user("should not load")]
      },
      fetchDiff: async () => {
        fetched = true
        return []
      },
      loadAgentsFiles: () => [{ path: "/path/to/repo/AGENTS.md", content: "Repo rule." }],
    })
    expect(fetched).toBe(false)
    expect(context).toBe("### AGENTS.md\nFrom /path/to/repo/AGENTS.md:\nRepo rule.")
  })

  test("omits failed sources instead of failing the rewrite", async () => {
    const context = await collectSessionContext({
      sessionID: "ses_partial",
      fetchMessages: async () => {
        throw new Error("messages unavailable")
      },
      fetchDiff: async () => [
        { file: "src/app.ts", patch: "+fixed", additions: 1, deletions: 0, status: "modified" },
      ],
      loadAgentsFiles: () => {
        throw new Error("agents unavailable")
      },
    })
    expect(context).toContain("### Session diff")
    expect(context).not.toContain("### Recent messages")
    expect(context).not.toContain("### AGENTS.md")
  })

  test("keeps messages when the diff request fails", async () => {
    const context = await collectSessionContext({
      sessionID: "ses_partial",
      fetchMessages: async () => [user("Fix the failing test")],
      fetchDiff: async () => {
        throw new Error("diff unavailable")
      },
      loadAgentsFiles: () => [],
    })
    expect(context).toContain("### Recent messages\nUser:\nFix the failing test")
    expect(context).not.toContain("### Session diff")
  })

  test("returns no context when the signal is already aborted", async () => {
    const controller = new AbortController()
    controller.abort()
    let called = false
    const context = await collectSessionContext({
      sessionID: "ses_abort",
      signal: controller.signal,
      fetchMessages: async () => {
        called = true
        return [user("late")]
      },
      fetchDiff: async () => {
        called = true
        return []
      },
      loadAgentsFiles: () => {
        called = true
        return []
      },
    })
    expect(context).toBe("")
    expect(called).toBe(false)
  })

  test("drops context when the signal aborts while requests are in flight", async () => {
    const controller = new AbortController()
    let resolveMessages: ((messages: readonly ContextSessionMessage[]) => void) | undefined
    const pending = collectSessionContext({
      sessionID: "ses_abort",
      signal: controller.signal,
      fetchMessages: () =>
        new Promise((resolve) => {
          resolveMessages = resolve
        }),
      fetchDiff: async () => [],
      loadAgentsFiles: () => [],
    })
    controller.abort()
    resolveMessages?.([user("late response")])
    expect(await pending).toBe("")
  })

  test("returns promptly on abort even when a request never settles", async () => {
    const controller = new AbortController()
    const pending = collectSessionContext({
      sessionID: "ses_hanging",
      signal: controller.signal,
      fetchMessages: () => new Promise(() => {}),
      fetchDiff: () => new Promise(() => {}),
      loadAgentsFiles: () => [],
    })
    controller.abort()
    expect(await pending).toBe("")
  })
})

describe("AGENTS.md discovery", () => {
  const home = "/path/to/home"
  const config = "/path/to/home/.config/opencode"

  test("resolves the OpenCode config directory from environment overrides", () => {
    expect(opencodeConfigDirectory({}, home)).toBe(config)
    expect(opencodeConfigDirectory({ XDG_CONFIG_HOME: "/custom/config" }, home)).toBe(
      "/custom/config/opencode",
    )
    expect(opencodeConfigDirectory({ XDG_CONFIG_HOME: "relative/config" }, home)).toBe(
      "/path/to/home/relative/config/opencode",
    )
    expect(
      opencodeConfigDirectory(
        { OPENCODE_CONFIG_DIR: " /explicit/opencode ", XDG_CONFIG_HOME: "/custom/config" },
        home,
      ),
    ).toBe("/explicit/opencode")
    expect(opencodeConfigDirectory({ OPENCODE_CONFIG_DIR: "  ", XDG_CONFIG_HOME: " " }, home)).toBe(
      config,
    )
  })

  test("lists the global file first and project ancestors from farthest to nearest", () => {
    expect(
      agentsFileCandidates({
        startDirectory: "/path/to/home/project/sub",
        homeDirectory: home,
        configDirectory: config,
      }),
    ).toEqual([
      "/path/to/home/.config/opencode/AGENTS.md",
      "/path/to/home/AGENTS.md",
      "/path/to/home/project/AGENTS.md",
      "/path/to/home/project/sub/AGENTS.md",
    ])
  })

  test("lists only the global file without a start directory", () => {
    expect(agentsFileCandidates({ homeDirectory: home, configDirectory: config })).toEqual([
      "/path/to/home/.config/opencode/AGENTS.md",
    ])
  })

  test("walks up to the filesystem root outside the home directory", () => {
    expect(
      agentsFileCandidates({
        startDirectory: "/work/app",
        homeDirectory: "/path/to/home",
        configDirectory: config,
      }),
    ).toEqual([
      "/path/to/home/.config/opencode/AGENTS.md",
      "/AGENTS.md",
      "/work/AGENTS.md",
      "/work/app/AGENTS.md",
    ])
  })

  test("does not duplicate the global file when it is also an ancestor", () => {
    const candidates = agentsFileCandidates({
      startDirectory: config,
      homeDirectory: home,
      configDirectory: config,
    })
    expect(candidates.filter((path) => path === "/path/to/home/.config/opencode/AGENTS.md")).toEqual([
      "/path/to/home/.config/opencode/AGENTS.md",
    ])
  })

  test("reads non-empty files in order and skips missing, empty, or failing reads", () => {
    const contents: Record<string, string | undefined> = {
      "/path/to/home/.config/opencode/AGENTS.md": "  Global rules.\n",
      "/path/to/home/AGENTS.md": "   \n",
      "/path/to/home/project/AGENTS.md": undefined,
      "/path/to/home/project/sub/AGENTS.md": "Sub rules.",
    }
    const files = readAgentsFiles({
      startDirectory: "/path/to/home/project/sub",
      homeDirectory: home,
      configDirectory: config,
      readTextFile: (path) => {
        if (path === "/path/to/home/project/AGENTS.md") throw new Error("unreadable")
        return contents[path]
      },
    })
    expect(files).toEqual([
      { path: "/path/to/home/.config/opencode/AGENTS.md", content: "Global rules." },
      { path: "/path/to/home/project/sub/AGENTS.md", content: "Sub rules." },
    ])
  })

  test("reads real files with the default reader", () => {
    const root = mkdtempSync(join(tmpdir(), "enhancer-agents-"))
    try {
      const configDirectory = join(root, "config")
      const projectDirectory = join(root, "project")
      mkdirSync(configDirectory)
      mkdirSync(projectDirectory)
      writeFileSync(join(configDirectory, "AGENTS.md"), "Global file.\n")
      writeFileSync(join(projectDirectory, "AGENTS.md"), "Project file.\n")
      const files = readAgentsFiles({
        startDirectory: projectDirectory,
        homeDirectory: root,
        configDirectory,
      })
      expect(files).toEqual([
        { path: join(configDirectory, "AGENTS.md"), content: "Global file." },
        { path: join(projectDirectory, "AGENTS.md"), content: "Project file." },
      ])
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
