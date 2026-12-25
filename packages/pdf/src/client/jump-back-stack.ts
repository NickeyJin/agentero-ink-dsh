export interface JumpOrigin {
  /** 1-based page number before the jump. */
  page: number
  /** Viewport vertical scroll offset in CSS px. */
  scrollTop: number
  /** Viewport horizontal scroll offset in CSS px (defaults to 0). */
  scrollLeft?: number
}

export const JUMP_BACK_STACK_MAX = 20
export const JUMP_BACK_DEDUPE_DISTANCE_PX = 50

export interface JumpBackStack {
  readonly entries: readonly JumpOrigin[]
}

export function createJumpBackStack(): JumpBackStack {
  return { entries: [] }
}

function originDistance(a: JumpOrigin, b: JumpOrigin): number {
  return Math.hypot((a.scrollLeft ?? 0) - (b.scrollLeft ?? 0), a.scrollTop - b.scrollTop)
}

/**
 * Push a pre-jump reading origin onto the stack, deduplicating near-identical
 * consecutive spots on the same page and capping stack depth at {@link JUMP_BACK_STACK_MAX}.
 */
export function pushJumpOrigin(stack: JumpBackStack, origin: JumpOrigin): JumpBackStack {
  if (!Number.isFinite(origin.page) || origin.page < 1 || !Number.isFinite(origin.scrollTop)) {
    return stack
  }
  const normalized: JumpOrigin = {
    page: Math.floor(origin.page),
    scrollTop: origin.scrollTop,
    scrollLeft: Number.isFinite(origin.scrollLeft) ? origin.scrollLeft : 0,
  }
  const top = stack.entries[stack.entries.length - 1]
  if (
    top !== undefined
    && top.page === normalized.page
    && originDistance(top, normalized) < JUMP_BACK_DEDUPE_DISTANCE_PX
  ) {
    return stack
  }
  const entries = [...stack.entries, normalized]
  if (entries.length > JUMP_BACK_STACK_MAX) {
    entries.shift()
  }
  return { entries }
}

export function popJumpOrigin(
  stack: JumpBackStack,
): { stack: JumpBackStack, origin: JumpOrigin } | null {
  if (stack.entries.length === 0) return null
  const entries = [...stack.entries]
  const origin = entries.pop()!
  return { stack: { entries }, origin }
}

export function peekJumpOrigin(stack: JumpBackStack): JumpOrigin | null {
  return stack.entries[stack.entries.length - 1] ?? null
}
