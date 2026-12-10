// ============================================
// STRATEGIST AGENT
// Proposes campaign structure, audiences and experiments
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { formatPaiseCompact } from '../utils/currency.js';
import { CONSTANTS } from '../config/constants.js';

export interface AudienceProposal {
  name: string;
  targeting: Record<string, unknown>;
  rationale: string;
  estimatedSize: string; // '100K-500K', '500K-1M', etc.
  priority: 'HIGH' | 'MEDIUM' | 'LOW';
}

export interface ExperimentProposal {
  name: string;
  type: 'CREATIVE' | 'AUDIENCE' | 'OFFER' | 'PLACEMENT' | 'BUDGET';
  hypothesis: string;
  variantA: Record<string, unknown>;
  variantB: Record<string, unknown>;
  metric: 'CPA' | 'ROAS' | 'CTR' | 'CVR';
  minSpendPaise: number;
  minDays: number;
  confidence: number;
}

export interface StructureProposal {
  campaignName: string;
  objective: string;
  adSets: Array<{
    name: string;
    targeting: Record<string, unknown>;
    budgetPaise: number;
    ads: Array<{
      name: string;
      creativeAngle: string;
      hook: string;
      format: string;
    }>;
  }>;
}

export interface StrategistOutput {
  audienceProposals: AudienceProposal[];
  experimentProposals: ExperimentProposal[];
  structureProposals: StructureProposal[];
  recommendations: AgentRecommendation[];
}

export class StrategistAgent extends BaseAgent {
  constructor() {
    super('STRATEGIST');
  }

  async execute(context: AgentContext): Promise<AgentResult<StrategistOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      const output = await this.strategize();
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, {
        audiences: output.audienceProposals.length,
        experiments: output.experimentProposals.length,
        structures: output.structureProposals.length,
      });
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async strategize(): Promise<StrategistOutput> {
    const config = getConfig();

    // Analyze current performance to inform strategy
    const performance = await this.getRecentPerformance();

    const audienceProposals = this.proposeAudiences(performance);
    const experimentProposals = this.proposeExperiments(performance);
    const structureProposals = this.proposeStructures(performance);

    // Generate recommendations from proposals
    this.generateRecommendations(audienceProposals, experimentProposals, structureProposals);

    return {
      audienceProposals,
      experimentProposals,
      structureProposals,
      recommendations: this.recommendations,
    };
  }

  private async getRecentPerformance() {
    const db = await getDatabase();
    const statements = await getPreparedStatements(db);
    const config = getConfig();

    const until = new Date().toISOString().split('T')[0];
    const since = new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0];

    // Get campaign performance from view
    const campaigns = await db.all('SELECT * FROM v_campaign_performance_7d') as any[];
    const ads = await db.all('SELECT * FROM v_ad_performance_with_dna') as any[];

    return { campaigns, ads };
  }

  private proposeAudiences(performance: { campaigns: any[]; ads: any[] }): AudienceProposal[] {
    const config = getConfig();
    const proposals: AudienceProposal[] = [];

    // 1. Broad interest-based (skincare/beauty)
    proposals.push({
      name: 'Broad - Skincare & Beauty Interests',
      targeting: {
        geo_locations: { countries: ['IN'], location_types: ['home'] },
        age_min: config.business.targetAgeMin,
        age_max: config.business.targetAgeMax,
        genders: [1, 2],
        interests: [
          { id: '6003139266461', name: 'Skin care' },
          { id: '6003107902455', name: 'Beauty' },
          { id: '6003384978892', name: 'Cosmetics' },
          { id: '6003020834693', name: 'Makeup' },
        ],
        flexible_spec: [
          { interests: [{ id: '6003139266461', name: 'Skin care' }] },
          { interests: [{ id: '6003107902455', name: 'Beauty' }] },
        ],
      },
      rationale: 'Broad interest targeting for cold audience - captures anyone interested in skincare/beauty',
      estimatedSize: '5M-10M',
      priority: 'HIGH',
    });

    // 2. Lookalike 1% of purchasers
    proposals.push({
      name: 'LAL 1% - Purchasers (180d)',
      targeting: {
        geo_locations: { countries: ['IN'], location_types: ['home'] },
        age_min: config.business.targetAgeMin,
        age_max: config.business.targetAgeMax,
        genders: [1, 2],
        custom_audiences: [{ id: 'LAL_PURCHASERS_1PCT_180D' }],
      },
      rationale: '1% lookalike of 180-day purchasers - high intent audience',
      estimatedSize: '2M-3M',
      priority: 'HIGH',
    });

    // 3. Lookalike 1% of high-value purchasers (AOV > ₹1500)
    proposals.push({
      name: 'LAL 1% - High Value Purchasers',
      targeting: {
        geo_locations: { countries: ['IN'], location_types: ['home'] },
        age_min: config.business.targetAgeMin,
        age_max: config.business.targetAgeMax,
        genders: [1, 2],
        custom_audiences: [{ id: 'LAL_HIGH_VALUE_PURCHASERS_1PCT' }],
      },
      rationale: 'Lookalike of high AOV customers - targets similar premium buyers',
      estimatedSize: '500K-1M',
      priority: 'MEDIUM',
    });

    // 4. Retargeting - website visitors (30d)
    proposals.push({
      name: 'Retargeting - Website Visitors 30d',
      targeting: {
        geo_locations: { countries: ['IN'], location_types: ['home'] },
        age_min: config.business.targetAgeMin,
        age_max: config.business.targetAgeMax,
        genders: [1, 2],
        custom_audiences: [{ id: 'WEB_VISITORS_30D' }],
        excluded_custom_audiences: [{ id: 'PURCHASERS_180D' }],
      },
      rationale: 'Retarget warm traffic excluding existing customers',
      estimatedSize: '100K-500K',
      priority: 'HIGH',
    });

    // 5. Retargeting - Add to cart / initiate checkout (7d)
    proposals.push({
      name: 'Retargeting - High Intent 7d',
      targeting: {
        geo_locations: { countries: ['IN'], location_types: ['home'] },
        age_min: config.business.targetAgeMin,
        age_max: config.business.targetAgeMax,
        genders: [1, 2],
        custom_audiences: [{ id: 'ADD_TO_CART_7D' }, { id: 'INITIATE_CHECKOUT_7D' }],
        excluded_custom_audiences: [{ id: 'PURCHASERS_180D' }],
      },
      rationale: 'High intent retargeting - closest to purchase',
      estimatedSize: '10K-50K',
      priority: 'HIGH',
    });

    // 6. Ingredient-specific interest (Vitamin C, Hyaluronic Acid, etc.)
    proposals.push({
      name: 'Interest - Vitamin C Serum',
      targeting: {
        geo_locations: { countries: ['IN'], location_types: ['home'] },
        age_min: config.business.targetAgeMin,
        age_max: config.business.targetAgeMax,
        genders: [1, 2],
        interests: [
          { id: '6003139266461', name: 'Skin care' },
        ],
        flexible_spec: [
          { interests: [{ id: '6003139266461', name: 'Skin care' }] },
          { behaviors: [{ id: '6002714895372', name: 'Online shopping' }] },
        ],
      },
      rationale: 'Target users interested in Vitamin C/brightening ingredients',
      estimatedSize: '1M-2M',
      priority: 'MEDIUM',
    });

    return proposals;
  }

  private proposeExperiments(performance: { campaigns: any[]; ads: any[] }): ExperimentProposal[] {
    const proposals: ExperimentProposal[] = [];

    // Creative experiment: Video vs Static
    proposals.push({
      name: 'Video vs Static Image - Cold Audience',
      type: 'CREATIVE',
      hypothesis: 'Video creatives will outperform static images for cold audience acquisition due to better ingredient demonstration',
      variantA: { format: 'video', hook: 'ingredient-story', angle: 'science-backed' },
      variantB: { format: 'image', hook: 'before-after', angle: 'results-focused' },
      metric: 'CPA',
      minSpendPaise: 500000, // ₹5,000
      minDays: 7,
      confidence: 0.7,
    });

    // Hook experiment: Problem-Agitation vs Social Proof
    proposals.push({
      name: 'Hook Test: Problem-Agitation vs Social Proof',
      type: 'CREATIVE',
      hypothesis: 'Problem-agitation hooks will drive higher CTR for pain-point aware audience',
      variantA: { hook: 'problem-agitation', format: 'video', angle: 'problem-solution' },
      variantB: { hook: 'social-proof', format: 'video', angle: 'results-focused' },
      metric: 'CTR',
      minSpendPaise: 300000,
      minDays: 5,
      confidence: 0.65,
    });

    // Offer experiment: Bundle vs Single
    proposals.push({
      name: 'Offer Test: 2-Bottle Bundle vs Single Bottle',
      type: 'OFFER',
      hypothesis: 'Bundle offer will increase AOV and improve ROAS despite higher CPA',
      variantA: { offer: 'bundle-savings', format: 'carousel', angle: 'value-bundle' },
      variantB: { offer: 'none', format: 'image', angle: 'results-focused' },
      metric: 'ROAS',
      minSpendPaise: 500000,
      minDays: 10,
      confidence: 0.6,
    });

    // Audience experiment: Broad vs LAL
    proposals.push({
      name: 'Audience Test: Broad Interest vs 1% LAL',
      type: 'AUDIENCE',
      hypothesis: 'Broad interest targeting with creative optimization will outperform 1% LAL at scale',
      variantA: { audience: 'BROAD_SKINCARE', targeting_type: 'interest' },
      variantB: { audience: 'LAL_1PCT_PURCHASERS', targeting_type: 'lookalike' },
      metric: 'CPA',
      minSpendPaise: 1000000, // ₹10,000
      minDays: 14,
      confidence: 0.55,
    });

    // Placement experiment: Reels vs Feed
    proposals.push({
      name: 'Placement Test: Reels vs Feed',
      type: 'PLACEMENT',
      hypothesis: 'Reels placement will have lower CPM and higher engagement for video creatives',
      variantA: { placement: 'reels', format: 'reel' },
      variantB: { placement: 'feed', format: 'video' },
      metric: 'CPA',
      minSpendPaise: 300000,
      minDays: 7,
      confidence: 0.6,
    });

    return proposals;
  }

  private proposeStructures(performance: { campaigns: any[]; ads: any[] }): StructureProposal[] {
    const config = getConfig();
    const proposals: StructureProposal[] = [];

    // Acquisition Campaign
    proposals.push({
      campaignName: 'Acquisition - Cold Traffic',
      objective: config.campaign.objective,
      adSets: [
        {
          name: 'Broad - Skincare Interests',
          targeting: {
            geo_locations: { countries: ['IN'], location_types: ['home'] },
            age_min: config.business.targetAgeMin,
            age_max: config.business.targetAgeMax,
            genders: [1, 2],
            interests: [{ id: '6003139266461', name: 'Skin care' }],
          },
          budgetPaise: Math.round(config.campaign.dailyBudgetPaise * 0.5),
          ads: [
            { name: 'Video - Ingredient Story', creativeAngle: 'science-backed', hook: 'ingredient-story', format: 'video' },
            { name: 'Carousel - Problem/Solution', creativeAngle: 'problem-solution', hook: 'problem-agitation', format: 'carousel' },
            { name: 'Static - Before/After', creativeAngle: 'results-focused', hook: 'before-after', format: 'image' },
          ],
        },
        {
          name: 'LAL 1% - Purchasers',
          targeting: {
            geo_locations: { countries: ['IN'], location_types: ['home'] },
            age_min: config.business.targetAgeMin,
            age_max: config.business.targetAgeMax,
            genders: [1, 2],
            custom_audiences: [{ id: 'LAL_PURCHASERS_1PCT_180D' }],
          },
          budgetPaise: Math.round(config.campaign.dailyBudgetPaise * 0.3),
          ads: [
            { name: 'Video - Social Proof', creativeAngle: 'results-focused', hook: 'social-proof', format: 'video' },
            { name: 'Static - Bundle Offer', creativeAngle: 'value-bundle', hook: 'urgency-scarcity', format: 'image' },
          ],
        },
      ],
    });

    // Retargeting Campaign
    proposals.push({
      campaignName: 'Retargeting - Warm Traffic',
      objective: config.campaign.objective,
      adSets: [
        {
          name: 'Website Visitors 30d (excl. purchasers)',
          targeting: {
            geo_locations: { countries: ['IN'], location_types: ['home'] },
            age_min: config.business.targetAgeMin,
            age_max: config.business.targetAgeMax,
            genders: [1, 2],
            custom_audiences: [{ id: 'WEB_VISITORS_30D' }],
            excluded_custom_audiences: [{ id: 'PURCHASERS_180D' }],
          },
          budgetPaise: Math.round(config.campaign.dailyBudgetPaise * 0.15),
          ads: [
            { name: 'Carousel - Product Benefits', creativeAngle: 'ingredient-focused', hook: 'education-value', format: 'carousel' },
            { name: 'Static - Limited Offer', creativeAngle: 'value-bundle', hook: 'urgency-scarcity', format: 'image' },
          ],
        },
        {
          name: 'High Intent - Add to Cart 7d',
          targeting: {
            geo_locations: { countries: ['IN'], location_types: ['home'] },
            age_min: config.business.targetAgeMin,
            age_max: config.business.targetAgeMax,
            genders: [1, 2],
            custom_audiences: [{ id: 'ADD_TO_CART_7D' }, { id: 'INITIATE_CHECKOUT_7D' }],
            excluded_custom_audiences: [{ id: 'PURCHASERS_180D' }],
          },
          budgetPaise: Math.round(config.campaign.dailyBudgetPaise * 0.05),
          ads: [
            { name: 'Static - Free Shipping', creativeAngle: 'value-bundle', hook: 'urgency-scarcity', format: 'image' },
            { name: 'Video - Founder Story', creativeAngle: 'founder-story', hook: 'founder-story', format: 'video' },
          ],
        },
      ],
    });

    return proposals;
  }

  private generateRecommendations(
    audiences: any[],
    experiments: any[],
    structures: any[]
  ): void {
    // Propose new audience tests
    for (const audience of audiences.filter(a => a.priority === 'HIGH')) {
      this.addRecommendation({
        actionType: 'CREATE_AD_SET',
        entityType: 'ad_set',
        payload: {
          name: audience.name,
          targeting: audience.targeting,
          daily_budget_paise: Math.round(getConfig().campaign.dailyBudgetPaise * 0.3),
          rationale: audience.rationale,
        },
        riskLevel: 'LOW',
        reason: `New audience proposal: ${audience.name} (${audience.estimatedSize})`,
        dataSummary: { estimatedSize: audience.estimatedSize, rationale: audience.rationale },
        confidence: 0.7,
      });
    }

    // Propose experiments
    for (const exp of experiments) {
      this.addRecommendation({
        actionType: 'CREATE_EXPERIMENT',
        entityType: 'campaign',
        payload: {
          name: exp.name,
          type: exp.type,
          hypothesis: exp.hypothesis,
          variant_a: exp.variantA,
          variant_b: exp.variantB,
          metric: exp.metric,
          min_spend_paise: exp.minSpendPaise,
          min_days: exp.minDays,
        },
        riskLevel: 'LOW',
        reason: `Experiment proposal: ${exp.name}`,
        dataSummary: { hypothesis: exp.hypothesis, metric: exp.metric, minSpend: exp.minSpendPaise },
        confidence: exp.confidence,
      });
    }
  }
}