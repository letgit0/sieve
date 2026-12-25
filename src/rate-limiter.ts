export type Reason =
  | "allowed"
  | "denied_limit"
  | "denied_blocked"
  | "denied_invalid";

export interface RateLimitConfig {
  /** Max allowed cost per window (integer, >= 0). */
  limit: number;
  /** Fixed window length in milliseconds (integer, > 0). */
  windowMs: number;
  /** Extra cost allowed above limit within a window (integer, >= 0). Default 0. */
  burst?: number;
  /** Block duration applied on abuse in milliseconds (integer, >= 0). Default 0. */
  penaltyMs?: number;
}

export interface RateLimitRequest {
  key: string;
  /** Integer >= 0. */
  cost: number;
  /** Caller-supplied timestamp in ms (integer >= 0). */
  nowMs: number;
  /** Optional idempotency token, scoped to (key, requestId) within the active window. */
  requestId?: string;
}

export interface RateLimitState {
  windowStartMs: number;
  used: number;
  blockedUntilMs: number;
  /** Request IDs that were counted in the active window. */
  seenRequestIds: string[];
  /** Last observed nowMs for this key (for monotonic-time guard). */
  lastSeenNowMs: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAtMs: number;
  retryAfterMs: number;
  reason: Reason;
}

export interface RateLimitResult {
  state: RateLimitState;
  decision: RateLimitDecision;
}

export interface NormalizedConfig {
  limit: number;
  windowMs: number;
  burst: number;
  penaltyMs: number;
}

export function initialState(): RateLimitState {
  return {
    windowStartMs: 0,
    used: 0,
    blockedUntilMs: 0,
    seenRequestIds: [],
    lastSeenNowMs: -1
  };
}

function isInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

export function normalizeConfig(config: RateLimitConfig): NormalizedConfig | null {
  if (!isInteger(config.limit) || config.limit < 0) return null;
  if (!isInteger(config.windowMs) || config.windowMs <= 0) return null;

  const burst = config.burst ?? 0;
  const penaltyMs = config.penaltyMs ?? 0;
  if (!isInteger(burst) || burst < 0) return null;
  if (!isInteger(penaltyMs) || penaltyMs < 0) return null;

  return { limit: config.limit, windowMs: config.windowMs, burst, penaltyMs };
}

function isValidRequest(request: RateLimitRequest): boolean {
  if (typeof request.key !== "string" || request.key.length === 0) return false;
  if (!isInteger(request.cost) || request.cost < 0) return false;
  if (!isInteger(request.nowMs) || request.nowMs < 0) return false;
  if (request.requestId !== undefined) {
    if (typeof request.requestId !== "string" || request.requestId.length === 0) return false;
  }
  return true;
}

function cloneState(state: RateLimitState): RateLimitState {
  return {
    windowStartMs: state.windowStartMs,
    used: state.used,
    blockedUntilMs: state.blockedUntilMs,
    seenRequestIds: [...state.seenRequestIds],
    lastSeenNowMs: state.lastSeenNowMs
  };
}

function isValidState(state: RateLimitState): boolean {
  if (!isInteger(state.windowStartMs) || state.windowStartMs < 0) return false;
  if (!isInteger(state.used) || state.used < 0) return false;
  if (!isInteger(state.blockedUntilMs) || state.blockedUntilMs < 0) return false;
  if (!isInteger(state.lastSeenNowMs) || state.lastSeenNowMs < -1) return false;
  if (!Array.isArray(state.seenRequestIds)) return false;
  if (!state.seenRequestIds.every((id) => typeof id === "string")) return false;
  return true;
}

function decision(
  allowed: boolean,
  reason: Reason,
  remaining: number,
  resetAtMs: number,
  retryAfterMs: number
): RateLimitDecision {
  return { allowed, reason, remaining, resetAtMs, retryAfterMs };
}

/**
 * Pure rate-limit evaluation.
 *
 * - Time is caller-supplied (deterministic).
 * - Does not mutate the input state.
 * - Invalid input/config/state => denied_invalid with state unchanged.
 */
export function evaluate(
  state: RateLimitState,
  config: RateLimitConfig,
  request: RateLimitRequest
): RateLimitResult {
  const normalized = normalizeConfig(config);

  // If we can't trust inputs, do not mutate state. Use safe fallbacks for the decision.
  if (!normalized || !isValidRequest(request) || !isValidState(state)) {
    const safeReset = isValidState(state) && normalized
      ? state.windowStartMs + normalized.windowMs
      : 0;
    const safeRemaining = isValidState(state) && normalized
      ? Math.max(0, normalized.limit + normalized.burst - state.used)
      : 0;
    return {
      state: cloneState(isValidState(state) ? state : initialState()),
      decision: decision(false, "denied_invalid", safeRemaining, safeReset, 0)
    };
  }

  const cap = normalized.limit + normalized.burst;
  const next = cloneState(state);

  // Monotonic time guard (per key).
  if (next.lastSeenNowMs !== -1 && request.nowMs < next.lastSeenNowMs) {
    const resetAtMs = next.windowStartMs + normalized.windowMs;
    const remaining = Math.max(0, cap - next.used);
    return {
      state: next,
      decision: decision(false, "denied_invalid", remaining, resetAtMs, 0)
    };
  }

  // Window reset (fixed window). A request at exactly resetAt falls into the next window.
  const isNewWindow =
    next.lastSeenNowMs === -1 ||
    request.nowMs >= next.windowStartMs + normalized.windowMs;
  if (isNewWindow) {
    next.windowStartMs = request.nowMs;
    next.used = 0;
    next.seenRequestIds = [];
  }

  next.lastSeenNowMs = request.nowMs;
  const resetAtMs = next.windowStartMs + normalized.windowMs;
  const remainingNow = Math.max(0, cap - next.used);

  // Blocked check. Blocked requests are not abusive and do not extend the block.
  if (request.nowMs < next.blockedUntilMs) {
    return {
      state: next,
      decision: decision(
        false,
        "denied_blocked",
        remainingNow,
        resetAtMs,
        next.blockedUntilMs - request.nowMs
      )
    };
  }

  // Idempotent replay: if requestId was already counted in this active window,
  // return an allowed decision without consuming budget again.
  if (request.requestId !== undefined && next.seenRequestIds.includes(request.requestId)) {
    return {
      state: next,
      decision: decision(true, "allowed", remainingNow, resetAtMs, 0)
    };
  }

  // Zero-cost request: allowed when not blocked/invalid, does not change used.
  if (request.cost === 0) {
    // Record requestId as seen so a replay is idempotent (and doesn't "count" anything new).
    if (request.requestId !== undefined) {
      next.seenRequestIds.push(request.requestId);
    }
    return {
      state: next,
      decision: decision(true, "allowed", remainingNow, resetAtMs, 0)
    };
  }

  // Capacity check.
  if (next.used + request.cost <= cap) {
    next.used += request.cost;
    if (request.requestId !== undefined) {
      next.seenRequestIds.push(request.requestId);
    }
    const remaining = Math.max(0, cap - next.used);
    return {
      state: next,
      decision: decision(true, "allowed", remaining, resetAtMs, 0)
    };
  }

  // Denied for exceeding capacity. This is "abuse" for penalty purposes (per spec).
  if (normalized.penaltyMs > 0) {
    const blockedUntil = request.nowMs + normalized.penaltyMs;
    next.blockedUntilMs = Math.max(next.blockedUntilMs, blockedUntil);
  }
  // Do not consume budget. Do not record requestId as counted (it was not applied).
  return {
    state: next,
    decision: decision(false, "denied_limit", remainingNow, resetAtMs, 0)
  };
}

/**
 * Convenience stateful adapter (I/O edge). Core logic stays in `evaluate`.
 */
export class RateLimiter {
  private readonly states = new Map<string, RateLimitState>();
  private readonly configs = new Map<string, NormalizedConfig>();
  private readonly defaultConfig: NormalizedConfig | null;

  constructor(defaultConfig?: RateLimitConfig) {
    this.defaultConfig = defaultConfig ? normalizeConfig(defaultConfig) : null;
  }

  setConfig(key: string, config: RateLimitConfig): void {
    const normalized = normalizeConfig(config);
    if (!normalized) {
      throw new Error(`Invalid rate limit config for key "${key}"`);
    }
    this.configs.set(key, normalized);
  }

  getState(key: string): RateLimitState {
    return cloneState(this.states.get(key) ?? initialState());
  }

  check(request: RateLimitRequest, configOverride?: RateLimitConfig): RateLimitDecision {
    const config =
      (configOverride ? normalizeConfig(configOverride) : null) ??
      this.configs.get(request.key) ??
      this.defaultConfig;

    if (!config) {
      // No config available: treat as invalid (safe, no mutation).
      return {
        allowed: false,
        remaining: 0,
        resetAtMs: 0,
        retryAfterMs: 0,
        reason: "denied_invalid"
      };
    }

    const prev = this.states.get(request.key) ?? initialState();
    const result = evaluate(prev, config, request);
    this.states.set(request.key, result.state);
    return result.decision;
  }
}
