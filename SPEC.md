# Rate Limiter Spec (v0.1)

## Domain

A deterministic, in-memory rate limiter for named keys (e.g., user IDs or API keys).  
The limiter enforces request quotas over fixed windows, supports weighted request costs, optional burst capacity, idempotent retries, and temporary penalties for abuse.

This is a **stateful, rule-heavy mini-domain** with no external I/O. Time is provided explicitly by the caller (a numeric timestamp in milliseconds) so behavior is deterministic and fast to test/mutate.

## Concepts

- **Key**: string identifier being limited.
- **Config**: rules for a key (or default rules).
  - `limit`: max allowed cost per window (integer, >= 0)
  - `windowMs`: fixed window length in milliseconds (integer, > 0)
  - `burst`: extra cost allowed above `limit` within a window (integer, >= 0, default 0)
  - `penaltyMs`: block duration applied on abuse (integer, >= 0, default 0)
- **State** (per key):
  - `windowStartMs`: start of current window
  - `used`: cost consumed in current window
  - `blockedUntilMs`: timestamp until which key is blocked (inclusive of boundary defined below)
  - `seenRequestIds`: request IDs already applied in the current window (for idempotency)
- **Request**:
  - `key`: string
  - `cost`: integer >= 0
  - `nowMs`: integer >= 0 (caller-supplied time)
  - `requestId` (optional): string; if provided, repeated submissions of the same request are idempotent within the same window
- **Decision**:
  - `allowed`: boolean
  - `remaining`: integer >= 0 (remaining budget after decision, including burst)
  - `resetAtMs`: integer (end of current window)
  - `retryAfterMs`: integer >= 0 (0 when allowed)
  - `reason`: `"allowed" | "denied_limit" | "denied_blocked" | "denied_invalid"`

## Invariants

The following must hold for all valid configurations, all reachable states, and all request sequences.

1. **Determinism**
   - Given the same initial state, config, and request sequence (including `nowMs` values), the limiter produces the same decisions and final state.

2. **No negative accounting**
   - `used >= 0`, `remaining >= 0`, `retryAfterMs >= 0`, `windowStartMs >= 0`, `blockedUntilMs >= 0` for all reachable states/decisions.

3. **Conservation of budget (within a window)**
   - For a window with effective capacity `cap = limit + burst`, `remaining == max(0, cap - used)` after every decision.
   - `used` only changes when a request is **allowed and counted** (not when denied, not when an idempotent replay is ignored).

4. **Fixed-window reset**
   - If `nowMs >= windowStartMs + windowMs` (or there is no current window), the key is evaluated in a new window starting at `nowMs` with `used = 0` and cleared `seenRequestIds` before applying the request.

5. **Window boundaries are well-formed**
   - `resetAtMs == windowStartMs + windowMs` for the window used to make the decision.
   - A request at exactly `nowMs == resetAtMs` is evaluated in the next window (not the expired one).

6. **Capacity rule (allow/deny)**
   - A non-blocked, valid request is allowed iff `used + cost <= limit + burst` in the active window.
   - A denied-over-limit request does not mutate `used`.

7. **Idempotency (no double-count)**
   - If a request includes a `requestId` that was already **counted** in the active window, submitting it again does not change `used` and returns the same `allowed` outcome class for that request (`allowed` with current remaining/reset) without consuming budget again.

8. **Idempotency scope**
   - Idempotency is scoped to `(key, requestId)` within the active window only. After a window reset, a previously seen `requestId` may be counted again (new window, new budget).

9. **Block/penalty enforcement**
   - If `nowMs < blockedUntilMs`, the request is denied with `reason = "denied_blocked"` and `retryAfterMs >= blockedUntilMs - nowMs`.
   - A blocked denial does not consume budget.

10. **Penalty application on abuse**
    - When a request exceeds the effective capacity (`cost > limit + burst` or `used + cost > limit + burst` depending on policy; see rule below) and `penaltyMs > 0`, the key becomes blocked until `max(blockedUntilMs, nowMs + penaltyMs)`.
    - The abuse decision itself is denied and does not consume budget.

11. **Abuse definition is explicit**
    - A request is "abusive" (triggers penalty) when it is denied for exceeding capacity. A request denied because the key is already blocked is **not** abusive and must not extend the block.

12. **Monotonic time assumption**
    - The limiter assumes `nowMs` is non-decreasing per key. If a request arrives with `nowMs` earlier than the key's last seen time, it is rejected as `denied_invalid` and does not mutate state (clock-skew protection).

13. **Invalid input is safe**
    - Invalid requests/configs (negative cost, non-integer values, empty key, negative limit/windowMs <= 0, etc.) are rejected with `reason = "denied_invalid"` and do not mutate state.

14. **Independence of keys**
    - Requests for different keys do not affect each other's state, decisions, or windows (given the same config resolution).

15. **Zero-cost requests**
    - A `cost = 0` request is allowed when not blocked and not invalid; it does not change `used` and does not trigger penalties.

## Explicit non-goals

- No persistence, networking, or external clock access (I/O at edges only).
- No distributed/multi-process coordination.
- No sliding-window or token-bucket algorithm (this spec is fixed-window + burst + penalty).
- No automatic cleanup/GC of old keys (can be added later as a separate module).
- No floating-point arithmetic for counters/time; use integers.
- No per-request dynamic config changes inside a decision (config is an input).

## Notes for tests/mutation

- The implementation should expose pure-ish functions that accept `(state, config, request)` and return `(nextState, decision)` to make property and mutation testing fast.
- A small stateful wrapper class/adapter is allowed at the edge, but core rules must be testable without it.
