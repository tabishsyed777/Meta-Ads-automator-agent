// ============================================
// COMPLIANCE AGENT
// Checks ads against Meta advertising policies
// Validates creative copy, landing pages, targeting
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { CONSTANTS } from '../config/constants.js';

export interface ComplianceCheckResult {
  entityType: 'campaign' | 'ad_set' | 'ad' | 'creative';
  entityId: string;
  entityName: string;
  passed: boolean;
  violations: ComplianceViolation[];
  warnings: ComplianceWarning[];
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}

export interface ComplianceViolation {
  policy: string;
  severity: 'ERROR' | 'WARNING';
  message: string;
  field?: string;
  suggestion?: string;
}

export interface ComplianceWarning {
  policy: string;
  message: string;
  field?: string;
  suggestion?: string;
}

export interface PolicyRule {
  id: string;
  name: string;
  category: 'CREATIVE' | 'TARGETING' | 'LANDING_PAGE' | 'PRODUCT' | 'GENERAL';
  check: (data: any) => ComplianceViolation[];
}

export interface ComplianceOutput {
  checks: ComplianceCheckResult[];
  overallPassed: boolean;
  criticalViolations: number;
  totalWarnings: number;
  recommendations: AgentRecommendation[];
}

export class ComplianceAgent extends BaseAgent {
  private policies: PolicyRule[] = [];

  constructor() {
    super('COMPLIANCE');
    this.initializePolicies();
  }

  async execute(context: AgentContext): Promise<AgentResult<ComplianceOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      const output = await this.runComplianceChecks();
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, {
        checks: output.checks.length,
        passed: output.overallPassed,
      });
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private initializePolicies(): void {
    this.policies = [
      // CREATIVE POLICIES
      {
        id: 'CREATIVE_001',
        name: 'No Before/After Body Images',
        category: 'CREATIVE',
        check: (data) => this.checkBeforeAfterImages(data),
      },
      {
        id: 'CREATIVE_002',
        name: 'No Misleading Claims',
        category: 'CREATIVE',
        check: (data) => this.checkMisleadingClaims(data),
      },
      {
        id: 'CREATIVE_003',
        name: 'No Personal Attributes Targeting',
        category: 'CREATIVE',
        check: (data) => this.checkPersonalAttributes(data),
      },
      {
        id: 'CREATIVE_004',
        name: 'Image Text Ratio',
        category: 'CREATIVE',
        check: (data) => this.checkImageTextRatio(data),
      },
      {
        id: 'CREATIVE_005',
        name: 'Prohibited Content',
        category: 'CREATIVE',
        check: (data) => this.checkProhibitedContent(data),
      },
      // TARGETING POLICIES
      {
        id: 'TARGETING_001',
        name: 'No Discriminatory Targeting',
        category: 'TARGETING',
        check: (data) => this.checkDiscriminatoryTargeting(data),
      },
      {
        id: 'TARGETING_002',
        name: 'Age Appropriate',
        category: 'TARGETING',
        check: (data) => this.checkAgeAppropriate(data),
      },
      // LANDING PAGE POLICIES
      {
        id: 'LANDING_001',
        name: 'Landing Page Functionality',
        category: 'LANDING_PAGE',
        check: (data) => this.checkLandingPageFunctionality(data),
      },
      {
        id: 'LANDING_002',
        name: 'Landing Page Content Match',
        category: 'LANDING_PAGE',
        check: (data) => this.checkLandingPageContentMatch(data),
      },
      // PRODUCT POLICIES (Skincare specific)
      {
        id: 'PRODUCT_001',
        name: 'Cosmetic Claims Compliance',
        category: 'PRODUCT',
        check: (data) => this.checkCosmeticClaims(data),
      },
      {
        id: 'PRODUCT_002',
        name: 'Ingredient Claims',
        category: 'PRODUCT',
        check: (data) => this.checkIngredientClaims(data),
      },
    ];
  }

  private async runComplianceChecks(): Promise<ComplianceOutput> {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    // Get active ads with creative data
    const ads = await db.all(`
      SELECT a.*, d.hook, d.format, d.offer, d.tone, d.angle,
             d.headline, d.primary_text, d.description, d.call_to_action
      FROM ads a
      LEFT JOIN creative_dna d ON d.ad_id = a.id
      WHERE a.account_id = ? AND a.status = 'ACTIVE' AND a.deleted_at IS NULL
    `, config.meta.adAccountId) as any[];

    const checks: ComplianceCheckResult[] = [];
    let overallPassed = true;
    let criticalViolations = 0;
    let totalWarnings = 0;

    for (const ad of ads) {
      const creativeData = {
        format: ad.format,
        headline: ad.headline,
        primaryText: ad.primary_text,
        description: ad.description,
        callToAction: ad.call_to_action,
        hook: ad.hook,
        angle: ad.angle,
      };

      const violations: ComplianceViolation[] = [];
      const warnings: ComplianceWarning[] = [];

      // Run all creative policies
      for (const policy of this.policies.filter(p => p.category === 'CREATIVE' || p.category === 'PRODUCT')) {
        try {
          const results = policy.check(creativeData);
          for (const v of results) {
            if (v.severity === 'ERROR') violations.push(v);
            else warnings.push({ policy: policy.name, message: v.message, field: v.field, suggestion: v.suggestion });
          }
        } catch (e) {
          logger.warn({ policy: policy.id, error: (e as Error).message }, 'Policy check failed');
        }
      }

      // Check landing page (would need URL from creative spec)
      const landingPageUrl = 'https://glowserum.in'; // Would come from creative spec
      if (landingPageUrl) {
        for (const policy of this.policies.filter(p => p.category === 'LANDING_PAGE')) {
          try {
            const results = policy.check({ url: landingPageUrl, creativeData });
            for (const v of results) {
              if (v.severity === 'ERROR') violations.push(v);
              else warnings.push({ policy: policy.name, message: v.message, field: v.field, suggestion: v.suggestion });
            }
          } catch (e) {
            logger.warn({ policy: policy.id, error: (e as Error).message }, 'Landing page check failed');
          }
        }
      }

      const passed = violations.length === 0;
      const riskLevel = violations.some(v => v.severity === 'ERROR') ? 'CRITICAL' :
                        violations.length > 0 ? 'HIGH' :
                        warnings.length > 0 ? 'MEDIUM' : 'LOW';

      if (!passed) overallPassed = false;
      criticalViolations += violations.filter(v => v.severity === 'ERROR').length;
      totalWarnings += warnings.length;

      checks.push({
        entityType: 'ad',
        entityId: ad.id,
        entityName: ad.name,
        passed,
        violations,
        warnings,
        riskLevel,
      });

      // Generate recommendations for violations
      if (!passed) {
        this.addRecommendation({
          actionType: 'PAUSE_AD',
          entityType: 'ad',
          entityId: ad.id,
          payload: { ad_id: ad.id, reason: 'POLICY_VIOLATION', violations: violations.map(v => v.message) },
          riskLevel: riskLevel as any,
          reason: `Policy violations detected: ${violations.map(v => v.message).join('; ')}`,
          dataSummary: { violations: violations.map(v => ({ policy: v.policy, message: v.message })), warnings: warnings.length },
          confidence: 0.95,
        });
      }
    }

    // Also check campaigns for targeting compliance
    const campaigns = await db.all('SELECT * FROM campaigns WHERE account_id = ? AND status = "ACTIVE" AND deleted_at IS NULL', config.meta.adAccountId) as any[];
    for (const campaign of campaigns) {
      const targeting = { age_min: 21, age_max: 40, genders: [1, 2] }; // Would come from ad sets
      for (const policy of this.policies.filter(p => p.category === 'TARGETING')) {
        try {
          const results = policy.check(targeting);
          for (const v of results) {
            if (v.severity === 'ERROR') {
              this.addRecommendation({
                actionType: 'PAUSE_CAMPAIGN',
                entityType: 'campaign',
                entityId: campaign.id,
                payload: { campaign_id: campaign.id, reason: 'TARGETING_VIOLATION', violation: v.message },
                riskLevel: 'CRITICAL',
                reason: `Targeting policy violation: ${v.message}`,
                dataSummary: { violation: v.message },
                confidence: 0.9,
              });
            }
          }
        } catch (e) {
          logger.warn({ policy: policy.id, error: (e as Error).message }, 'Campaign targeting check failed');
        }
      }
    }

    return {
      checks,
      overallPassed,
      criticalViolations,
      totalWarnings,
      recommendations: this.recommendations,
    };
  }

  // ============================================
  // POLICY CHECK IMPLEMENTATIONS
  // ============================================

  private checkBeforeAfterImages(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const text = `${data.headline || ''} ${data.primaryText || ''} ${data.description || ''}`.toLowerCase();

    // Meta prohibits close-up before/after body parts
    const beforeAfterPatterns = [
      /before\s*\/\s*after/i,
      /before\s+and\s+after/i,
      /transformation/i,
      /dramatic\s+change/i,
    ];

    for (const pattern of beforeAfterPatterns) {
      if (pattern.test(text) && data.format === 'image') {
        violations.push({
          policy: 'No Before/After Body Images',
          severity: 'ERROR',
          message: 'Before/after images of body parts violate Meta policy. Use lifestyle or ingredient-focused imagery instead.',
          field: 'creative',
          suggestion: 'Replace with lifestyle shot or ingredient visualization',
        });
        break;
      }
    }

    return violations;
  }

  private checkMisleadingClaims(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const text = `${data.headline || ''} ${data.primaryText || ''} ${data.description || ''}`.toLowerCase();

    const misleadingPatterns = [
      { pattern: /guaranteed\s+(results|work|effect)/i, msg: '"Guaranteed" claims are misleading' },
      { pattern: /permanent(ly)?/i, msg: '"Permanent" claims for skincare are misleading' },
      { pattern: /miracle/i, msg: '"Miracle" claims are prohibited' },
      { pattern: /cure|treat|heal/i, msg: 'Medical claims (cure/treat/heal) require drug approval' },
      { pattern: /fda\s+approved/i, msg: 'FDA approval claims for cosmetics are misleading' },
      { pattern: /dermatologist\s+recommended/i, msg: 'Dermatologist recommendation claims require substantiation' },
      { pattern: /clinically\s+proven/i, msg: '"Clinically proven" requires study citation' },
      { pattern: /instant(ly)?/i, msg: '"Instant" results claims are typically misleading for skincare' },
      { pattern: /overnight/i, msg: '"Overnight" results claims are misleading' },
      { pattern: /100%\s+(natural|organic|pure)/i, msg: 'Absolute percentage claims require certification' },
    ];

    for (const { pattern, msg } of misleadingPatterns) {
      if (pattern.test(text)) {
        violations.push({
          policy: 'No Misleading Claims',
          severity: 'ERROR',
          message: msg,
          field: 'copy',
          suggestion: 'Use softer language: "helps improve", "visibly reduces", "clinically tested"',
        });
      }
    }

    return violations;
  }

  private checkPersonalAttributes(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const text = `${data.headline || ''} ${data.primaryText || ''} ${data.description || ''}`.toLowerCase();

    // Meta prohibits implying personal attributes
    const personalAttrPatterns = [
      { pattern: /your\s+(acne|wrinkles|dark\s+spots|pigmentation|scars)/i, msg: 'Implies user has specific condition' },
      { pattern: /if\s+you\s+(have|suffer|struggle)/i, msg: 'Directly addresses personal health condition' },
      { pattern: /embarrassed\s+by/i, msg: 'Implies negative personal attribute' },
      { pattern: /hide\s+your/i, msg: 'Implies user needs to hide something' },
      { pattern: /self-conscious/i, msg: 'Targets personal insecurity' },
    ];

    for (const { pattern, msg } of personalAttrPatterns) {
      if (pattern.test(text)) {
        violations.push({
          policy: 'No Personal Attributes Targeting',
          severity: 'WARNING',
          message: msg,
          field: 'copy',
          suggestion: 'Reframe to aspirational: "Achieve clearer skin" instead of "Fix your acne"',
        });
      }
    }

    return violations;
  }

  private checkImageTextRatio(data: any): ComplianceViolation[] {
    // Would need actual image analysis - placeholder
    return [];
  }

  private checkProhibitedContent(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const text = `${data.headline || ''} ${data.primaryText || ''} ${data.description || ''}`.toLowerCase();

    const prohibitedPatterns = [
      { pattern: /before\s+after/i, msg: 'Before/after comparisons in ad images prohibited' },
      { pattern: /nude|naked/i, msg: 'Nudity or implied nudity prohibited' },
      { pattern: /shock|graphic|disturbing/i, msg: 'Shocking or disturbing content prohibited' },
    ];

    for (const { pattern, msg } of prohibitedPatterns) {
      if (pattern.test(text)) {
        violations.push({
          policy: 'Prohibited Content',
          severity: 'ERROR',
          message: msg,
          field: 'creative',
        });
      }
    }

    return violations;
  }

  private checkDiscriminatoryTargeting(data: any): ComplianceViolation[] {
    // Would check targeting spec for discriminatory criteria
    return [];
  }

  private checkAgeAppropriate(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const minAge = data.age_min || 0;
    const maxAge = data.age_max || 100;

    if (minAge < 18) {
      violations.push({
        policy: 'Age Appropriate',
        severity: 'ERROR',
        message: 'Targeting users under 18 for skincare products may violate policy',
        field: 'targeting',
        suggestion: 'Set minimum age to 18+',
      });
    }

    return violations;
  }

  private checkLandingPageFunctionality(data: any): ComplianceViolation[] {
    // Would need actual page crawl - placeholder
    const warnings: ComplianceViolation[] = [];
    warnings.push({
      policy: 'Landing Page Functionality',
      severity: 'WARNING',
      message: 'Automated landing page check not implemented - manual verification recommended',
      field: 'landing_page',
      suggestion: 'Verify page loads, has clear CTA, matches ad creative, and has privacy policy',
    });
    return warnings;
  }

  private checkLandingPageContentMatch(data: any): ComplianceViolation[] {
    // Would compare ad creative to landing page content
    return [];
  }

  private checkCosmeticClaims(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const text = `${data.headline || ''} ${data.primaryText || ''} ${data.description || ''}`.toLowerCase();

    // India-specific: Drugs and Cosmetics Act compliance
    const drugClaimPatterns = [
      { pattern: /anti.?aging/i, msg: '"Anti-aging" may be considered drug claim in India' },
      { pattern: /wrinkle\s+removal/i, msg: '"Wrinkle removal" is a drug claim' },
      { pattern: /skin\s+lightening|fairness|whitening/i, msg: 'Skin lightening/whitening claims restricted in India' },
      { pattern: /pimple\s+removal|acne\s+treatment/i, msg: 'Acne treatment claims require drug license' },
      { pattern: /dermatologist\s+recommended/i, msg: 'Requires substantiation and disclosure' },
    ];

    for (const { pattern, msg } of drugClaimPatterns) {
      if (pattern.test(text)) {
        violations.push({
          policy: 'Cosmetic Claims Compliance (India)',
          severity: 'ERROR',
          message: msg,
          field: 'copy',
          suggestion: 'Use cosmetic language: "reduces appearance of", "improves look of", "brightens"',
        });
      }
    }

    return violations;
  }

  private checkIngredientClaims(data: any): ComplianceViolation[] {
    const violations: ComplianceViolation[] = [];
    const text = `${data.headline || ''} ${data.primaryText || ''} ${data.description || ''}`.toLowerCase();

    // Ingredient percentage claims
    const pctPattern = /(\d+)%\s*(vitamin\s+c|hyaluronic|retinol|niacinamide|peptide)/i;
    const match = text.match(pctPattern);
    if (match) {
      const pct = parseInt(match[1] ?? "");
      const ingredient = match[2];
      if (!ingredient) return violations;
      if (pct > 20 && ingredient.includes('vitamin c')) {
        violations.push({
          policy: 'Ingredient Claims',
          severity: 'WARNING',
          message: `High percentage claim (${pct}% ${ingredient}) requires stability data`,
          field: 'copy',
          suggestion: 'Ensure you have stability testing documentation',
        });
      }
    }

    return violations;
  }
}