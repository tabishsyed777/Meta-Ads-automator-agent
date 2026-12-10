// ============================================
// SKEPTIC AGENT
// Challenges each proposal before it reaches human
// Reduces false positives, forces rigorous thinking
// ============================================

import { BaseAgent, AgentContext, AgentResult, AgentRecommendation } from './base.js';
import { getConfig } from '../config/index.js';
import { logger } from '../utils/logging.js';
import { CONSTANTS } from '../config/constants.js';

export interface SkepticChallenge {
  recommendationId: number;
  challenge: string;
  severity: 'CONCERN' | 'BLOCKER';
  evidence: string;
  counterArgument: string;
  suggestedFix?: string;
}

export interface SkepticOutput {
  challenges: SkepticChallenge[];
  approvedRecommendations: AgentRecommendation[];
  blockedRecommendations: AgentRecommendation[];
  requiresHumanReview: AgentRecommendation[];
  summary: {
    total: number;
    approved: number;
    blocked: number;
    needsReview: number;
  };
}

export class SkepticAgent extends BaseAgent {
  constructor() {
    super('SKEPTIC');
  }

  async execute(context: AgentContext): Promise<AgentResult<SkepticOutput>> {
    this.context = context;
    this.recommendations = [];
    this.decisions = [];

    await this.recordAgentRun('STARTED', { trigger: context.trigger }, {});

    try {
      // Get recommendations from previous agents (passed via context metadata)
      const incomingRecs = (context.metadata?.recommendations as AgentRecommendation[]) || [];
      const output = await this.challengeRecommendations(incomingRecs);
      await this.recordAgentRun('COMPLETED', { trigger: context.trigger }, output.summary);
      return { success: true, data: output, recommendations: this.recommendations, decisions: this.decisions };
    } catch (error) {
      await this.recordAgentRun('FAILED', { trigger: context.trigger }, {}, (error as Error).message);
      return { success: false, error: (error as Error).message, recommendations: [], decisions: this.decisions };
    }
  }

  private async challengeRecommendations(recs: AgentRecommendation[]): Promise<SkepticOutput> {
    const config = getConfig();
    const challenges: SkepticChallenge[] = [];
    const approved: AgentRecommendation[] = [];
    const blocked: AgentRecommendation[] = [];
    const needsReview: AgentRecommendation[] = [];

    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
        if (!rec) continue;
      const recChallenges = this.challengeRecommendation(rec, i);

      if (recChallenges.some(c => c.severity === 'BLOCKER')) {
        blocked.push(rec);
        challenges.push(...recChallenges);
      } else if (recChallenges.some(c => c.severity === 'CONCERN')) {
        needsReview.push(rec);
        challenges.push(...recChallenges);
      } else {
        approved.push(rec);
      }
    }

    // Add skeptic notes to recommendations that need review
    for (const rec of needsReview) {
      const recChallenges = challenges.filter(c => c.recommendationId === recs.indexOf(rec));
      rec.payload.skeptic_notes = recChallenges.map(c => c.challenge).join('; ');
    }

    for (const rec of blocked) {
      const recChallenges = challenges.filter(c => c.recommendationId === recs.indexOf(rec));
      rec.payload.skeptic_notes = `BLOCKED: ${recChallenges.map(c => c.challenge).join('; ')}`;
    }

    return {
      challenges,
      approvedRecommendations: approved,
      blockedRecommendations: blocked,
      requiresHumanReview: needsReview,
      summary: {
        total: recs.length,
        approved: approved.length,
        blocked: blocked.length,
        needsReview: needsReview.length,
      },
    };
  }

  private challengeRecommendation(rec: AgentRecommendation, index: number): SkepticChallenge[] {
    const challenges: SkepticChallenge[] = [];

    // Challenge 1: Insufficient data
    if (rec.actionType !== 'NO_ACTION' && rec.actionType !== 'CREATE_EXPERIMENT') {
      const minData = rec.dataSummary as any;
      if (minData.daysWithData !== undefined && minData.daysWithData < 7) {
        challenges.push({
          recommendationId: index,
          challenge: `Only ${minData.daysWithData} days of data - Meta recommends 7+ days for statistical significance`,
          severity: 'CONCERN',
          evidence: `daysWithData: ${minData.daysWithData}, min recommended: 7`,
          counterArgument: 'Early signal may be noise; wait for full learning phase',
          suggestedFix: 'Add "wait for 7 days" condition or lower confidence',
        });
      }

      if (minData.conversions !== undefined && minData.conversions < 5) {
        challenges.push({
          recommendationId: index,
          challenge: `Only ${minData.conversions} conversions - CPA estimates unstable below 10-15 conversions`,
          severity: 'CONCERN',
          evidence: `conversions: ${minData.conversions}, stable threshold: 10-15`,
          counterArgument: 'Low conversion count = high variance in CPA; decision may reverse with more data',
          suggestedFix: 'Require min 10 conversions or use Bayesian CPA estimate',
        });
      }

      if (minData.spendPaise !== undefined && minData.spendPaise < 200000) { // ₹2,000
        challenges.push({
          recommendationId: index,
          challenge: `Only ₹${(minData.spendPaise / 100).toFixed(0)} spend - below 1x target CPA, insufficient for reliable CPA`,
          severity: 'CONCERN',
          evidence: `spend: ₹${(minData.spendPaise / 100).toFixed(0)}, target CPA: ₹${(getConfig().campaign.targetCpaPaise / 100).toFixed(0)}`,
          counterArgument: 'Need at least 1-2x target CPA in spend to estimate CPA reliably',
          suggestedFix: 'Require min spend = 2x target CPA before budget decisions',
        });
      }
    }

    // Challenge 2: Budget change limits
    if (rec.actionType === 'UPDATE_BUDGET') {
      const changePct = Number(rec.dataSummary?.changePct || 0);
      const maxChange = getConfig().safety.maxDailyBudgetChangePct;

      if (Math.abs(changePct) > maxChange) {
        challenges.push({
          recommendationId: index,
          challenge: `Budget change ${changePct.toFixed(1)}% exceeds max daily limit of ${maxChange}%`,
          severity: 'BLOCKER',
          evidence: `proposed change: ${changePct.toFixed(1)}%, max allowed: ${maxChange}%`,
          counterArgument: 'Hard safety limit - cannot be overridden',
          suggestedFix: `Clamp to ${maxChange}% change or split over multiple days`,
        });
      } else if (Math.abs(changePct) > maxChange * 0.8) {
        challenges.push({
          recommendationId: index,
          challenge: `Budget change ${changePct.toFixed(1)}% is near the ${maxChange}% daily limit`,
          severity: 'CONCERN',
          evidence: `proposed: ${changePct.toFixed(1)}%, limit: ${maxChange}%`,
          counterArgument: 'Large single-day changes can reset learning phase',
          suggestedFix: 'Consider smaller incremental changes over 2-3 days',
        });
      }
    }

    // Challenge 3: Pausing based on short-term anomaly
    if (rec.actionType.includes('PAUSE')) {
      const daysWithData = Number(rec.dataSummary?.daysWithData || 0);
      if (daysWithData < 3) {
        challenges.push({
          recommendationId: index,
          challenge: `Pausing after only ${daysWithData} days - Meta learning phase takes 7 days`,
          severity: 'BLOCKER',
          evidence: `daysWithData: ${daysWithData}, learning phase: 7 days`,
          counterArgument: 'Early performance volatility is normal; pausing resets learning',
          suggestedFix: 'Wait for 7-day learning phase unless spend > 3x target CPA with 0 conversions',
        });
      }

      const spend = Number(rec.dataSummary?.spendPaise || 0);
      const targetCpa = getConfig().campaign.targetCpaPaise;
      if (spend < targetCpa * 3 && (Number(rec.dataSummary?.conversions || 0)) === 0) {
        challenges.push({
          recommendationId: index,
          challenge: `Pausing with only ${(spend / 100).toFixed(0)} spend and 0 conversions - need 3x target CPA (₹${(targetCpa * 3 / 100).toFixed(0)}) for statistical validity`,
          severity: 'BLOCKER',
          evidence: `spend: ₹${(spend / 100).toFixed(0)}, 3x target CPA: ₹${(targetCpa * 3 / 100).toFixed(0)}`,
          counterArgument: '0 conversions with low spend is expected variance, not signal',
          suggestedFix: 'Set minimum spend threshold before pause decisions',
        });
      }
    }

    // Challenge 4: Creative fatigue false positives
    if (rec.actionType === 'PAUSE_AD' && rec.reason.includes('FATIGUE')) {
      const frequency = Number(rec.dataSummary?.frequency || 0);
      const ctrDrop = Number(rec.dataSummary?.ctrDropPct || 0);

      if (frequency < 2.0) {
        challenges.push({
          recommendationId: index,
          challenge: `Frequency ${frequency.toFixed(1)} is below typical fatigue threshold (2.5+) - may be CTR variance`,
          severity: 'CONCERN',
          evidence: `frequency: ${frequency.toFixed(1)}, threshold: 2.5`,
          counterArgument: 'Low frequency fatigue signals often reverse; could be audience saturation not creative',
          suggestedFix: 'Require frequency > 2.5 AND CTR drop > 30% over 14 days',
        });
      }

      if (ctrDrop < 30) {
        challenges.push({
          recommendationId: index,
          challenge: `CTR drop ${ctrDrop.toFixed(0)}% below 30% threshold - within normal variance`,
          severity: 'CONCERN',
          evidence: `ctrDrop: ${ctrDrop.toFixed(0)}%, threshold: 30%`,
          counterArgument: 'CTR fluctuates daily; 30% drop over 14 days is meaningful threshold',
          suggestedFix: 'Use 14-day rolling CTR comparison, not 3-day',
        });
      }
    }

    // Challenge 5: Scaling based on ROAS without CPA guard
    if (rec.actionType === 'UPDATE_BUDGET' && rec.reason.includes('GOOD_CPA')) {
      const roas = Number(rec.dataSummary?.roas7d || 0);
      const cpa = Number(rec.dataSummary?.cpa7d || 0);
      const targetCpa = getConfig().campaign.targetCpaPaise;

      if (roas > 3 && cpa > targetCpa * 1.2) {
        challenges.push({
          recommendationId: index,
          challenge: `High ROAS (${roas.toFixed(1)}x) but CPA (${(cpa / 100).toFixed(0)}) above target (${(targetCpa / 100).toFixed(0)}) - may be high AOV not efficient acquisition`,
          severity: 'CONCERN',
          evidence: `ROAS: ${roas.toFixed(1)}, CPA: ₹${(cpa / 100).toFixed(0)}, target: ₹${(targetCpa / 100).toFixed(0)}`,
          counterArgument: 'ROAS can be inflated by few high-AOV orders; CPA is primary metric for scaling',
          suggestedFix: 'Require CPA < target CPA AND ROAS > threshold for scale-up',
        });
      }
    }

    // Challenge 6: New audience/creative without experiment structure
    if (rec.actionType === 'CREATE_AD_SET' || rec.actionType === 'CREATE_AD') {
      const hasExperiment = rec.payload?.experiment_id || rec.payload?.hypothesis;
      if (!hasExperiment) {
        challenges.push({
          recommendationId: index,
          challenge: 'New entity created without experiment structure - cannot measure incremental impact',
          severity: 'CONCERN',
          evidence: 'No experiment_id or hypothesis in payload',
          counterArgument: 'Without controlled test, cannot attribute performance to new variable',
          suggestedFix: 'Wrap in A/B test with hypothesis, or add to existing experiment',
        });
      }
    }

    // Challenge 7: Conflicting recommendations
    // This would need cross-recommendation analysis - placeholder

    // Challenge 8: Policy risk
    if (rec.actionType.includes('CREATE') && rec.riskLevel === 'LOW') {
      // Creative generation should have compliance check
      challenges.push({
        recommendationId: index,
        challenge: 'New creative/asset created without compliance verification',
        severity: 'CONCERN',
        evidence: 'Compliance agent should review before creation',
        counterArgument: 'Policy violations can lead to account restrictions',
        suggestedFix: 'Route through Compliance agent before Executor',
      });
    }

    return challenges;
  }
}