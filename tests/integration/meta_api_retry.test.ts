// ============================================
// INTEGRATION TESTS - META API RETRY LOGIC
// ============================================

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { withRetry } from '../../src/meta/client.js';
import { resetConfig } from '../../src/config/index.js';
import { CONSTANTS } from '../../src/config/constants.js';

describe('Meta API Retry Logic', () => {
  beforeEach(() => {
    resetConfig();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('retries on rate limit error', async () => {
    let callCount = 0;

    const result = await withRetry(async () => {
      callCount++;
      if (callCount < 3) {
        const error = new Error('Rate limit exceeded') as any;
        error.code = 17; // Rate limit error code
        throw error;
      }
      return 'success';
    }, 'test-operation');

    expect(result).toBe('success');
    expect(callCount).toBe(3);
  });

  it('retries on timeout', async () => {
    let callCount = 0;

    const result = await withRetry(async () => {
      callCount++;
      if (callCount < 2) {
        const error = new Error('ETIMEDOUT') as any;
        error.code = 'ETIMEDOUT';
        throw error;
      }
      return 'success';
    }, 'test-operation');

    expect(result).toBe('success');
    expect(callCount).toBe(2);
  });

  it('does not retry on token error', async () => {
    let callCount = 0;

    await expect(
      withRetry(async () => {
        callCount++;
        const error = new Error('Invalid access token') as any;
        error.code = 190;
        throw error;
      }, 'test-operation')
    ).rejects.toThrow('Invalid access token');

    expect(callCount).toBe(1); // No retry
  });

  it('does not retry on OAuth error', async () => {
    let callCount = 0;

    await expect(
      withRetry(async () => {
        callCount++;
        const error = new Error('OAuthException') as any;
        error.code = 102;
        throw error;
      }, 'test-operation')
    ).rejects.toThrow('OAuthException');

    expect(callCount).toBe(1);
  });

  it('fails after max retries', async () => {
    let callCount = 0;

    await expect(
      withRetry(async () => {
        callCount++;
        throw new Error('Persistent error');
      }, 'test-operation', 3)
    ).rejects.toThrow('Persistent error');

    // Initial + 2 retries for non-rate-limit errors (attempts 0, 1, then fail on attempt 2)
    expect(callCount).toBe(3);
  });

  it('uses exponential backoff', async () => {
    const delays: number[] = [];
    let callCount = 0;

    const originalSetTimeout = global.setTimeout;
    global.setTimeout = vi.fn((cb, delay) => {
      delays.push(delay);
      return originalSetTimeout(cb, 0);
    }) as any;

    await expect(
      withRetry(async () => {
        callCount++;
        throw new Error('Persistent error');
      }, 'test-operation', 3)
    ).rejects.toThrow();

    // 2 retries for non-rate-limit errors (attempts 0 and 1)
    expect(delays.length).toBe(2);
    expect(delays[0]).toBeLessThanOrEqual(CONSTANTS.BASE_RETRY_DELAY_MS * 2);
    expect(delays[1]).toBeLessThanOrEqual(CONSTANTS.BASE_RETRY_DELAY_MS * 4);

    global.setTimeout = originalSetTimeout;
  });
});