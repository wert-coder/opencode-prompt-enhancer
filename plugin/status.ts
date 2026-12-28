/**
 * Enhancer footer status and context-toggle helpers. Pure TypeScript so the
 * labels and toggle logic can be tested offline.
 */

export type EnhanceStatus = "ready" | "rewriting" | "failed"

export const ENHANCE_STATUS_LABELS: Readonly<Record<EnhanceStatus, string>> = {
  ready: "✨ ready",
  rewriting: "✨ rewriting…",
  failed: "✨ failed",
}

export type FooterTone = "muted" | "info" | "error"

export function footerTone(status: EnhanceStatus): FooterTone {
  if (status === "rewriting") return "info"
  if (status === "failed") return "error"
  return "muted"
}

/** Footer text; when context is disabled, make that visible next to the status. */
export function footerStatusText(status: EnhanceStatus, contextEnabled: boolean): string {
  const label = ENHANCE_STATUS_LABELS[status]
  return contextEnabled ? label : `${label} · context off`
}

/** Stored state defaults to context on when the setting is absent. */
export function isContextEnabled(value: boolean | undefined): boolean {
  return value !== false
}

/** Flip the persisted context setting (absent means on, so the next value is off). */
export function toggleContextEnabled(value: boolean | undefined): boolean {
  return !isContextEnabled(value)
}
