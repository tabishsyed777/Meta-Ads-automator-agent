// ============================================
// UNIT TESTS - CURRENCY UTILITIES
// ============================================

import { describe, it, expect } from 'vitest';
import {
  toPaise,
  fromPaise,
  formatPaise,
  formatPaiseCompact,
  calculateCPA,
  calculateROAS,
  calculateCTR,
  calculateCPC,
  calculateCPM,
  calculateCVR,
  calculateBudgetUtilization,
  calculateBudgetDelta,
  clampBudgetChange,
  roundToNearest,
} from '../../src/utils/currency.js';

describe('Currency Utilities', () => {
  describe('toPaise / fromPaise', () => {
    it('converts rupees to paise', () => {
      expect(toPaise(100)).toBe(10000);
      expect(toPaise(500.50)).toBe(50050);
      expect(toPaise(0)).toBe(0);
    });

    it('converts paise to rupees', () => {
      expect(fromPaise(10000)).toBe(100);
      expect(fromPaise(50050)).toBe(500.5);
      expect(fromPaise(0)).toBe(0);
    });

    it('round trips correctly', () => {
      const original = 1234.56;
      expect(fromPaise(toPaise(original))).toBeCloseTo(original, 2);
    });
  });

  describe('formatPaise', () => {
    it('formats as Indian currency', () => {
      expect(formatPaise(200000)).toBe('₹2,000.00');
      expect(formatPaise(50000)).toBe('₹500.00');
      expect(formatPaise(10000000)).toBe('₹1,00,000.00');
    });
  });

  describe('formatPaiseCompact', () => {
    it('formats compact notation', () => {
      expect(formatPaiseCompact(50000)).toBe('₹500');
      expect(formatPaiseCompact(200000)).toBe('₹2.0K');
      expect(formatPaiseCompact(500000)).toBe('₹5.0K'); // 500000 paise = ₹5,000 = 5K
      expect(formatPaiseCompact(50000000)).toBe('₹5.0L'); // 50000000 paise = ₹5,00,000 = 5L
      expect(formatPaiseCompact(10000000)).toBe('₹1.0L'); // 10000000 paise = ₹1,00,000 = 1L
    });
  });

  describe('calculateCPA', () => {
    it('calculates cost per acquisition', () => {
      expect(calculateCPA(100000, 2)).toBe(50000);
      expect(calculateCPA(50000, 1)).toBe(50000);
    });

    it('returns null for zero conversions', () => {
      expect(calculateCPA(100000, 0)).toBeNull();
    });
  });

  describe('calculateROAS', () => {
    it('calculates return on ad spend', () => {
      expect(calculateROAS(200000, 100000)).toBe(2);
      expect(calculateROAS(150000, 100000)).toBe(1.5);
    });

    it('returns null for zero spend', () => {
      expect(calculateROAS(100000, 0)).toBeNull();
    });
  });

  describe('calculateCTR', () => {
    it('calculates click-through rate', () => {
      expect(calculateCTR(100, 10000)).toBe(0.01);
      expect(calculateCTR(50, 5000)).toBe(0.01);
    });

    it('returns 0 for zero impressions', () => {
      expect(calculateCTR(100, 0)).toBe(0);
    });
  });

  describe('calculateCPC', () => {
    it('calculates cost per click', () => {
      expect(calculateCPC(100000, 200)).toBe(500);
    });

    it('returns null for zero clicks', () => {
      expect(calculateCPC(100000, 0)).toBeNull();
    });
  });

  describe('calculateCPM', () => {
    it('calculates cost per mille', () => {
      expect(calculateCPM(50000, 10000)).toBe(5000);
    });

    it('returns null for zero impressions', () => {
      expect(calculateCPM(100000, 0)).toBeNull();
    });
  });

  describe('calculateCVR', () => {
    it('calculates conversion rate', () => {
      expect(calculateCVR(10, 200)).toBe(0.05);
    });

    it('returns null for zero clicks', () => {
      expect(calculateCVR(10, 0)).toBeNull();
    });
  });

  describe('calculateBudgetUtilization', () => {
    it('calculates budget utilization percentage', () => {
      expect(calculateBudgetUtilization(50000, 100000)).toBe(0.5);
      expect(calculateBudgetUtilization(100000, 100000)).toBe(1);
      expect(calculateBudgetUtilization(120000, 100000)).toBe(1.2);
    });

    it('returns 0 for zero budget', () => {
      expect(calculateBudgetUtilization(100000, 0)).toBe(0);
    });
  });

  describe('calculateBudgetDelta', () => {
    it('calculates percentage change', () => {
      expect(calculateBudgetDelta(100000, 120000)).toBe(0.2);
      expect(calculateBudgetDelta(100000, 80000)).toBe(-0.2);
      expect(calculateBudgetDelta(100000, 100000)).toBe(0);
    });

    it('handles zero current budget', () => {
      expect(calculateBudgetDelta(0, 100000)).toBe(0);
    });
  });

  describe('clampBudgetChange', () => {
    it('clamps increases to max percentage', () => {
      expect(clampBudgetChange(100000, 150000, 20)).toBe(120000); // 20% max increase
      expect(clampBudgetChange(100000, 200000, 20)).toBe(120000);
    });

    it('clamps decreases to max percentage', () => {
      expect(clampBudgetChange(100000, 50000, 20)).toBe(80000); // 20% max decrease
      expect(clampBudgetChange(100000, 0, 20)).toBe(80000);
    });

    it('allows changes within limit', () => {
      expect(clampBudgetChange(100000, 110000, 20)).toBe(110000);
      expect(clampBudgetChange(100000, 90000, 20)).toBe(90000);
    });
  });

  describe('roundToNearest', () => {
    it('rounds to nearest specified value', () => {
      expect(roundToNearest(12345, 100)).toBe(12300);
      expect(roundToNearest(12367, 100)).toBe(12400);
      expect(roundToNearest(12345, 1000)).toBe(12000);
    });
  });
});