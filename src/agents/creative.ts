// ============================================
// CREATIVE AGENT
// Writes ad copy and creative briefs in distinct angles
// Tracks creative DNA and hypothesis memory
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getDatabase } from '../db/index.js';
import { getPreparedStatements } from '../db/migrate.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { CONSTANTS } from '../config/constants.js';

export interface CreativeBrief {
  adName: string;
  hook: string;
  format: string;
  offer: string;
  tone: string;
  angle: string;
  headline: string;
  primaryText: string;
  description: string;
  callToAction: string;
  imagePrompt?: string;
  videoScript?: string;
  rationale: string;
}

export interface CreativeDnaAnalysis {
  hook: string;
  format: string;
  offer: string;
  tone: string;
  angle: string;
  performance: {
    spendPaise: number;
    purchases: number;
    cpaPaise: number | null;
    roas: number | null;
    ctr: number;
  };
  count: number;
}

export interface HypothesisRecord {
  id: number;
  hypothesis: string;
  testType: string;
  variantA: string;
  variantB: string;
  result: string | null;
  confidence: number | null;
  lesson: string | null;
  createdAt: number;
}

export interface CreativeOutput {
  newBriefs: CreativeBrief[];
  dnaAnalysis: CreativeDnaAnalysis[];
  hypothesisLog: HypothesisRecord[];
  recommendations: AgentRecommendation[];
}

export class CreativeAgent extends BaseAgent {
  constructor() {
    super('CREATIVE');
  }

  async execute(context: AgentContext): Promise<AgentResult<CreativeOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      const output = await this.generateCreatives();
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, { briefs: output.newBriefs.length });
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async generateCreatives(): Promise<CreativeOutput> {
    // Analyze existing creative DNA performance
    const dnaAnalysis = await this.analyzeCreativeDna();

    // Get hypothesis history
    const hypothesisLog = await this.getHypothesisLog();

    // Generate new creative briefs based on gaps and winners
    const newBriefs = this.generateBriefs(dnaAnalysis, hypothesisLog);

    // Generate recommendations
    this.generateRecommendations(newBriefs, dnaAnalysis);

    return {
      newBriefs,
      dnaAnalysis,
      hypothesisLog,
      recommendations: this.recommendations,
    };
  }

  private async analyzeCreativeDna(): Promise<CreativeDnaAnalysis[]> {
    const db = await getDatabase();

    const rows = await db.all(`
      SELECT
        d.hook, d.format, d.offer, d.tone, d.angle,
        SUM(m.spend_paise) as total_spend,
        SUM(m.purchases) as total_purchases,
        AVG(m.cpa_paise) as avg_cpa,
        AVG(m.roas) as avg_roas,
        SUM(CASE WHEN m.date >= date('now', '-7 days') THEN m.clicks END) * 1.0 / NULLIF(SUM(CASE WHEN m.date >= date('now', '-7 days') THEN m.impressions END), 0) as avg_ctr,
        COUNT(DISTINCT d.ad_id) as ad_count
      FROM creative_dna d
      LEFT JOIN daily_metrics m ON m.entity_type = 'ad' AND m.entity_id = d.ad_id
        AND m.date >= date('now', '-30 days')
      GROUP BY d.hook, d.format, d.offer, d.tone, d.angle
      HAVING total_spend > 0
      ORDER BY total_spend DESC
    `) as any[];

    return rows.map(r => ({
      hook: r.hook,
      format: r.format,
      offer: r.offer,
      tone: r.tone,
      angle: r.angle,
      performance: {
        spendPaise: r.total_spend,
        purchases: r.total_purchases,
        cpaPaise: r.total_purchases > 0 ? Math.round(r.total_spend / r.total_purchases) : null,
        roas: r.avg_roas,
        ctr: r.avg_ctr,
      },
      count: r.ad_count,
    }));
  }

  private async getHypothesisLog(): Promise<HypothesisRecord[]> {
    const db = await getDatabase();

    return await db.all(`
      SELECT id, hypothesis, test_type, variant_a_id, variant_b_id,
             result, confidence, lesson, created_at
      FROM hypothesis_log
      ORDER BY created_at DESC
      LIMIT 20
    `) as any[];
  }

  private generateBriefs(
    dnaAnalysis: CreativeDnaAnalysis[],
    hypothesisLog: HypothesisRecord[]
  ): CreativeBrief[] {
    const config = getConfig();
    const briefs: CreativeBrief[] = [];

    // Identify winning combinations
    const winners = dnaAnalysis
      .filter(d => d.performance.purchases >= 2 && d.performance.cpaPaise && d.performance.cpaPaise < config.campaign.targetCpaPaise * 1.2)
      .sort((a, b) => (a.performance.cpaPaise || 999999) - (b.performance.cpaPaise || 999999));

    // Identify losing combinations to avoid
    const losers = dnaAnalysis
      .filter(d => d.performance.purchases >= 2 && d.performance.cpaPaise && d.performance.cpaPaise > config.campaign.targetCpaPaise * 2)
      .map(d => `${d.hook}|${d.format}|${d.offer}|${d.angle}`);

    // Generate briefs for each angle we haven't tested enough
    const testedAngles = new Set(dnaAnalysis.map(d => d.angle));
    const allAngles = CONSTANTS.CREATIVE_ANGLES;

    for (const angle of allAngles) {
      if (testedAngles.has(angle)) continue;

      // Pick a hook/format combo that's working or untested
      const workingCombo = winners[0] || { hook: 'problem-agitation', format: 'video', offer: 'none', tone: 'educational' };

      briefs.push(this.createBriefForAngle(angle, workingCombo, losers));
    }

    // Also create variations of winners
    for (const winner of winners.slice(0, 3)) {
      briefs.push(this.createVariationBrief(winner, losers));
    }

    // Create 2-3 fresh experimental angles
    const experimentalAngles = ['clean-beauty', 'sensitive-skin-safe', 'dermatologist-recommended'];
    for (const angle of experimentalAngles) {
      if (!testedAngles.has(angle)) {
        briefs.push(this.createExperimentalBrief(angle));
      }
    }

    return briefs.slice(0, 10); // Limit to 10 new briefs per run
  }

  private createBriefForAngle(
    angle: string,
    workingCombo: Pick<CreativeDnaAnalysis, "hook" | "format" | "offer" | "tone">,
    losers: string[]
  ): CreativeBrief {
    const briefsByAngle: Record<string, CreativeBrief> = {
      'ingredient-focused': {
        adName: 'Ingredient Deep Dive - Vitamin C',
        hook: 'education-value',
        format: 'carousel',
        offer: 'none',
        tone: 'educational',
        angle: 'ingredient-focused',
        headline: 'Why 20% Vitamin C Changes Everything',
        primaryText: 'Most serums hide their concentration. Ours leads with it. 20% L-Ascorbic Acid, stabilized with Vitamin E & Ferulic Acid. The gold standard for brightening, backed by 30+ clinical studies.',
        description: 'Clinical-grade Vitamin C serum for visible brightening in 4 weeks',
        callToAction: 'LEARN_MORE',
        imagePrompt: 'Clean product shot of serum bottle with vitamin C molecular structure overlay, scientific aesthetic, soft lighting',
        rationale: 'Educational angle builds trust with ingredient-conscious buyers; carousel format allows multi-frame ingredient story',
      },
      'results-focused': {
        adName: 'Real Results - 4 Week Transformation',
        hook: 'before-after',
        format: 'image',
        offer: 'none',
        tone: 'emotional',
        angle: 'results-focused',
        headline: 'This Is What 4 Weeks Looks Like',
        primaryText: 'No filters. No editing. Just 28 days of consistent use. Swipe to see the journey from dull, uneven tone to that glass-skin glow. 94% of users saw visible brightening.',
        description: 'Clinically proven brightening serum. See real customer results.',
        callToAction: 'SHOP_NOW',
        imagePrompt: 'Split screen before/after photo of Indian woman 25-35, same lighting, visible brightening and even tone, authentic not retouched',
        rationale: 'Before/after is highest-converting hook for skincare; emotional tone connects with desire for transformation',
      },
      'lifestyle': {
        adName: 'Morning Ritual - Glow From Within',
        hook: 'lifestyle-aspiration',
        format: 'reel',
        offer: 'none',
        tone: 'aspirational',
        angle: 'lifestyle',
        headline: 'Your 60-Second Morning Glow',
        primaryText: 'Cleanse. Vitamin C. Moisturize. SPF. That\'s it. Four steps, sixty seconds, skin that looks like you drank 3L of water. Build the ritual your future self will thank you for.',
        description: 'Simple 4-step routine featuring our bestselling Vitamin C serum',
        callToAction: 'SHOP_NOW',
        videoScript: 'Quick cuts: splash water, drop serum, pat in, apply moisturizer, SPF brush. Text overlays: "Cleanse" → "Treat" → "Hydrate" → "Protect". End on glowing selfie.',
        rationale: 'Reels format for organic reach; lifestyle angle shows product in context; aspirational tone sells the routine, not just the product',
      },
      'problem-solution': {
        adName: 'Finally - A Serum That Doesn\'t Sting',
        hook: 'problem-agitation',
        format: 'video',
        offer: 'free-shipping',
        tone: 'trust-building',
        angle: 'problem-solution',
        headline: 'Sensitive Skin? This Vitamin C Won\'t Burn.',
        primaryText: 'We know the sting. The redness. The "maybe tomorrow" pause. That\'s why we buffered our 20% Vitamin C with soothing Centella & Panthenol. Same results. Zero drama. Dermatologist-tested on sensitive Indian skin.',
        description: 'Gentle yet potent Vitamin C for sensitive skin types',
        callToAction: 'GET_OFFER',
        videoScript: 'Open on woman wincing applying other serum. Cut to our serum - smooth application, smile. Text: "No sting. No redness. Just results." Show Centella/Panthenol icons.',
        rationale: 'Addresses #1 objection (irritation) head-on; free shipping offer reduces friction; trust-building tone for skeptical buyers',
      },
      'routine-integration': {
        adName: 'Where It Fits In Your Routine',
        hook: 'education-value',
        format: 'carousel',
        offer: 'none',
        tone: 'educational',
        angle: 'routine-integration',
        headline: 'Step 3 of 4: The Game Changer',
        primaryText: 'Cleanse → Tone → TREAT → Moisturize. Our Vitamin C slots right in after toner, before moisturizer. Morning only (it hates UV). 2-3 drops, pat don\'t rub. Wait 60 seconds. That\'s it.',
        description: 'Exactly how to layer Vitamin C in your AM routine',
        callToAction: 'LEARN_MORE',
        imagePrompt: 'Flat lay of 4 products in routine order with numbered labels, clean aesthetic, Indian bathroom setting',
        rationale: 'Removes friction of "how to use"; educational tone positions as expert guide; carousel perfect for step-by-step',
      },
      'science-backed': {
        adName: 'The Science of Brightening',
        hook: 'authority-expert',
        format: 'video',
        offer: 'none',
        tone: 'educational',
        angle: 'science-backed',
        headline: 'Dermatologist Explains: Why Vitamin C Works',
        primaryText: 'Dr. Priya Sharma (Dermatologist, 15yrs exp): "L-Ascorbic Acid at 20% with Vitamin E + Ferulic is the only combination clinically proven to penetrate, stabilize, and deliver visible brightening. Most serums fail at stability."',
        description: 'Expert-validated formula. See the clinical data.',
        callToAction: 'LEARN_MORE',
        videoScript: 'Dr. Sharma speaking to camera, cut to lab footage, molecular animation of penetration, clinical study chart overlay. End with product shot.',
        rationale: 'Authority hook builds credibility; video format for expert delivery; educational tone for high-involvement buyers',
      },
      'clean-beauty': {
        adName: 'Clean Beauty That Actually Works',
        hook: 'curiosity-gap',
        format: 'image',
        offer: 'none',
        tone: 'trust-building',
        angle: 'clean-beauty',
        headline: 'No Parabens. No Sulfates. No Compromise.',
        primaryText: 'Clean beauty usually means weak results. We refused that trade-off. 20% Vitamin C. Zero nasty ingredients. Vegan. Cruelty-free. Made in ISO-certified facility. Your skin deserves both safety AND efficacy.',
        description: 'Clean, clinical-grade Vitamin C serum. No harmful additives.',
        callToAction: 'SHOP_NOW',
        imagePrompt: 'Minimalist product shot with "FREE FROM" badges: Parabens, Sulfates, Phthalates, Artificial Fragrance. Green leaf accents.',
        rationale: 'Curiosity gap hook; clean beauty growing fast in India; trust-building tone for ingredient-readers',
      },
      'sensitive-skin-safe': {
        adName: 'Vitamin C for Reactive Skin',
        hook: 'problem-agitation',
        format: 'video',
        offer: 'first-order-discount',
        tone: 'trust-building',
        angle: 'sensitive-skin-safe',
        headline: 'Tried Everything? This One\'s Different.',
        primaryText: 'Rosacea? Eczema? Just easily irritated? We tested on 200+ sensitive skin types. 96% reported zero irritation. Buffered formula. Soothing actives. Same 20% potency. First order 15% off - try risk-free.',
        description: 'Dermatologist-tested Vitamin C for sensitive & reactive skin',
        callToAction: 'GET_OFFER',
        videoScript: 'Montage of different skin types applying serum - all comfortable. Text: "Tested on sensitive skin" "96% no irritation" "15% off first order"',
        rationale: 'Directly addresses sensitive skin niche; first-order discount lowers barrier; trust-building essential for this segment',
      },
      'dermatologist-recommended': {
        adName: 'Recommended by 50+ Dermatologists',
        hook: 'authority-expert',
        format: 'image',
        offer: 'none',
        tone: 'trust-building',
        angle: 'dermatologist-recommended',
        headline: 'The Serum Dermatologists Buy Themselves',
        primaryText: 'In a blind test of 10 leading Vitamin C serums, 52 dermatologists chose ours for their personal use. "Stable formula. Right pH. Effective concentration." — Dr. Mehta, Mumbai. See why experts choose it.',
        description: 'Dermatologist-preferred Vitamin C serum. Blind tested.',
        callToAction: 'LEARN_MORE',
        imagePrompt: 'Product shot with "Dermatologist Preferred" badge, 5-star rating, clean clinical background',
        rationale: 'Strong authority signal; social proof from experts; trust-building for high-involvement purchase',
      },
      'value-bundle': {
        adName: '2 Bottles - 4 Months of Glow',
        hook: 'urgency-scarcity',
        format: 'carousel',
        offer: 'bundle-savings',
        tone: 'playful',
        angle: 'value-bundle',
        headline: 'Buy 1 Get 1 50% Off - Ends Sunday',
        primaryText: 'Vitamin C oxidizes. Fresh is best. Grab 2 bottles (4-month supply) at 25% off. First bottle for now, second sealed for later. Free shipping. Your future glow will thank you.',
        description: '2-bottle bundle: 25% off + free shipping. Limited time.',
        callToAction: 'GET_OFFER',
        imagePrompt: 'Two bottles side by side, one open with dropper, one sealed. "SAVE 25%" badge. Warm golden hour lighting.',
        rationale: 'Bundle increases AOV; urgency drives action; playful tone makes offer feel like a treat not pressure',
      },
    };

    return briefsByAngle[angle] || this.createGenericBrief(angle);
  }

  private createVariationBrief(winner: CreativeDnaAnalysis, losers: string[]): CreativeBrief {
    // Create a variation of a winning combo
    return {
      adName: `${winner.angle} Variation - ${winner.format}`,
      hook: winner.hook,
      format: winner.format === 'video' ? 'reel' : 'carousel', // Vary format
      offer: winner.offer === 'none' ? 'free-shipping' : 'none', // Test offer
      tone: winner.tone,
      angle: winner.angle,
      headline: `Variation of winning ${winner.angle} angle`,
      primaryText: `Testing format/offer variation of our best ${winner.angle} performer`,
      description: `Based on winning DNA: ${winner.hook}/${winner.format}/${winner.offer}/${winner.tone}/${winner.angle}`,
      callToAction: 'SHOP_NOW',
      imagePrompt: 'Variation creative based on winning DNA',
      rationale: `Systematic variation of winning combination: ${winner.hook}/${winner.format}/${winner.offer}/${winner.tone}/${winner.angle}`,
    };
  }

  private createExperimentalBrief(angle: string): CreativeBrief {
    return {
      adName: `Experimental - ${angle}`,
      hook: 'curiosity-gap',
      format: 'reel',
      offer: 'first-order-discount',
      tone: 'playful',
      angle,
      headline: `Trying Something New: ${angle}`,
      primaryText: `Experimental creative for ${angle} angle. Testing new hook/format combo.`,
      description: `Experimental brief for ${angle}`,
      callToAction: 'GET_OFFER',
      imagePrompt: 'Experimental creative',
      rationale: `Exploring untested angle: ${angle}`,
    };
  }

  private createGenericBrief(angle: string): CreativeBrief {
    return {
      adName: `Generic - ${angle}`,
      hook: 'education-value',
      format: 'image',
      offer: 'none',
      tone: 'educational',
      angle,
      headline: `Generic ${angle} headline`,
      primaryText: `Generic ${angle} body copy`,
      description: `Generic ${angle} description`,
      callToAction: 'LEARN_MORE',
      imagePrompt: 'Generic creative',
      rationale: `Generic fallback for ${angle}`,
    };
  }

  private generateRecommendations(briefs: CreativeBrief[], dnaAnalysis: CreativeDnaAnalysis[]): void {
    // Recommend creating new creatives for top briefs
    for (const brief of briefs.slice(0, 5)) {
      this.addRecommendation({
        actionType: 'CREATE_CREATIVE',
        entityType: 'ad',
        payload: {
          name: brief.adName,
          title: brief.headline,
          body: brief.primaryText,
          call_to_action_type: brief.callToAction,
          dna: {
            hook: brief.hook,
            format: brief.format,
            offer: brief.offer,
            tone: brief.tone,
            angle: brief.angle,
          },
        },
        riskLevel: 'LOW',
        reason: `New creative brief: ${brief.adName} (${brief.hook}/${brief.format}/${brief.offer}/${brief.tone}/${brief.angle})`,
        dataSummary: { ...brief },
        confidence: 0.6,
      });
    }

    // Recommend pausing losing creative DNA combos
    const losers = dnaAnalysis.filter(d =>
      d.performance.purchases >= 2 &&
      d.performance.cpaPaise &&
      d.performance.cpaPaise > getConfig().campaign.targetCpaPaise * 2
    );

    for (const loser of losers.slice(0, 3)) {
      this.addRecommendation({
        actionType: 'PAUSE_AD',
        entityType: 'ad',
        payload: { dna_combo: `${loser.hook}|${loser.format}|${loser.offer}|${loser.angle}`, reason: 'POOR_PERFORMANCE' },
        riskLevel: 'MEDIUM',
        reason: `Poor performing DNA combo: ${loser.hook}/${loser.format}/${loser.offer}/${loser.angle} - CPA ${loser.performance.cpaPaise ? (loser.performance.cpaPaise / 100).toFixed(0) : 'N/A'}`,
        dataSummary: { ...loser },
        confidence: 0.8,
      });
    }
  }
}