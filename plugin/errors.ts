/** Short, single-line descriptions for user-facing error messages. */

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === "string") return error
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { readonly message?: unknown }).message
    if (typeof message === "string") return message
  }
  try {
    const serialized = JSON.stringify(error)
    if (typeof serialized === "string") return serialized
  } catch {
    // Fall through to String() for values JSON cannot serialize.
  }
  return String(error)
}

export function shortError(error: unknown, maxLength = 160): string {
  const limit = Math.max(8, Math.floor(maxLength))
  const message = errorMessage(error).replace(/\s+/g, " ").trim()
  if (message === "") return "Unknown error"
  if (message.length <= limit) return message
  return `${message.slice(0, limit - 1)}…`
}
