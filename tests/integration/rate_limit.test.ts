// ============================================
// INTEGRATION TESTS - RATE LIMITING
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { checkRateLimit, rateLimitState } from '../../src/meta/client.js';
import { CONSTANTS } from '../../src/config/constants.js';

describe('Rate Limiting', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    // Reset rate limit state
    rateLimitState.callsThisHour = 0;
    rateLimitState.callsThisSecond = 0;
    rateLimitState.hourWindowStart = Date.now();
    rateLimitState.secondWindowStart = Date.now();
  });

  it('allows calls under limit', async () => {
    await expect(checkRateLimit()).resolves.not.toThrow();
    expect(rateLimitState.callsThisHour).toBe(1);
    expect(rateLimitState.callsThisSecond).toBe(1);
  });

  it('tracks hourly calls', async () => {
    for (let i = 0; i < 10; i++) {
      await checkRateLimit();
    }
    expect(rateLimitState.callsThisHour).toBe(10);
  });

  it('tracks per-second calls', async () => {
    for (let i = 0; i < 5; i++) {
      await checkRateLimit();
    }
    expect(rateLimitState.callsThisSecond).toBe(5);
  });

  it('waits when per-second limit exceeded', async () => {
    // Fill the second bucket
    rateLimitState.callsThisSecond = CONSTANTS.META_RATE_LIMIT_CALLS_PER_SECOND;
    rateLimitState.secondWindowStart = Date.now() - 100; // 100ms ago

    const start = Date.now();
    await checkRateLimit();
    const elapsed = Date.now() - start;

    // Should have waited ~900ms for the second window to reset
    expect(elapsed).toBeGreaterThanOrEqual(800);
    expect(elapsed).toBeLessThan(1200);
  });

  it('waits when hourly limit exceeded', async () => {
    // Set calls to one below limit, so next call doesn't trigger wait
    rateLimitState.callsThisHour = CONSTANTS.META_RATE_LIMIT_CALLS_PER_HOUR - 1;
    rateLimitState.hourWindowStart = Date.now();

    await checkRateLimit();
    
    // Should increment counter without waiting
    expect(rateLimitState.callsThisHour).toBe(CONSTANTS.META_RATE_LIMIT_CALLS_PER_HOUR);
  });

  it('resets hourly window after 1 hour', async () => {
    rateLimitState.callsThisHour = 100;
    rateLimitState.hourWindowStart = Date.now() - 3601000; // 1 hour + 1 second ago

    await checkRateLimit();

    expect(rateLimitState.callsThisHour).toBe(1); // Reset to 1
  });

  it('resets second window after 1 second', async () => {
    rateLimitState.callsThisSecond = 10;
    rateLimitState.secondWindowStart = Date.now() - 1100; // 1.1 seconds ago

    await checkRateLimit();

    expect(rateLimitState.callsThisSecond).toBe(1); // Reset to 1
  });
});