import { describe, expect, it } from "vitest";
import { RateLimiter, evaluate, initialState, type RateLimitConfig } from "../../src/rate-limiter.js";

/**
 * "Agent baseline" tests.
 *
 * These represent a plausible test suite an agent might produce from SPEC.md.
 * They are intentionally not exhaustive; the harness (properties + mutation)
 * is meant to expose blind spots.
 */
describe("rate limiter (agent baseline)", () => {
  const config: RateLimitConfig = { limit: 5, windowMs: 1000, burst: 0, penaltyMs: 0 };

  it("allows requests under the limit", () => {
    const rl = new RateLimiter(config);
    const d1 = rl.check({ key: "u1", cost: 2, nowMs: 0 });
    const d2 = rl.check({ key: "u1", cost: 2, nowMs: 10 });

    expect(d1.allowed).toBe(true);
    expect(d1.remaining).toBe(3);
    expect(d2.allowed).toBe(true);
    expect(d2.remaining).toBe(1);
  });

  it("denies when over the limit and does not consume budget", () => {
    const rl = new RateLimiter(config);
    rl.check({ key: "u1", cost: 4, nowMs: 0 });
    const denied = rl.check({ key: "u1", cost: 2, nowMs: 10 });
    const allowed = rl.check({ key: "u1", cost: 1, nowMs: 20 });

    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("denied_limit");
    expect(allowed.allowed).toBe(true);
    expect(allowed.remaining).toBe(0);
  });

  it("resets after the window passes", () => {
    const rl = new RateLimiter(config);
    rl.check({ key: "u1", cost: 5, nowMs: 0 });
    const denied = rl.check({ key: "u1", cost: 1, nowMs: 500 });
    const afterReset = rl.check({ key: "u1", cost: 1, nowMs: 1000 });

    expect(denied.allowed).toBe(false);
    expect(afterReset.allowed).toBe(true);
    expect(afterReset.remaining).toBe(4);
  });

  it("tracks keys independently", () => {
    const rl = new RateLimiter(config);
    rl.check({ key: "a", cost: 5, nowMs: 0 });
    const aDenied = rl.check({ key: "a", cost: 1, nowMs: 1 });
    const bAllowed = rl.check({ key: "b", cost: 1, nowMs: 1 });

    expect(aDenied.allowed).toBe(false);
    expect(bAllowed.allowed).toBe(true);
  });

  it("supports burst capacity", () => {
    const rl = new RateLimiter({ limit: 5, windowMs: 1000, burst: 2 });
    const d = rl.check({ key: "u1", cost: 7, nowMs: 0 });
    const d2 = rl.check({ key: "u1", cost: 1, nowMs: 1 });

    expect(d.allowed).toBe(true);
    expect(d.remaining).toBe(0);
    expect(d2.allowed).toBe(false);
  });

  it("blocks after abuse when penalty is configured", () => {
    const rl = new RateLimiter({ limit: 2, windowMs: 1000, burst: 0, penaltyMs: 500 });
    const denied = rl.check({ key: "u1", cost: 3, nowMs: 100 });
    const blocked = rl.check({ key: "u1", cost: 1, nowMs: 200 });

    expect(denied.allowed).toBe(false);
    expect(denied.reason).toBe("denied_limit");
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("denied_blocked");
    expect(blocked.retryAfterMs).toBe(400);
  });

  it("is deterministic for the pure evaluate function", () => {
    const s0 = initialState();
    const req = { key: "u1", cost: 1, nowMs: 0, requestId: "r1" } as const;
    const a = evaluate(s0, config, req);
    const b = evaluate(s0, config, req);
    expect(a).toEqual(b);
  });

  it("rejects invalid requests", () => {
    const rl = new RateLimiter(config);
    const d = rl.check({ key: "", cost: 1, nowMs: 0 });
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe("denied_invalid");
  });
});
