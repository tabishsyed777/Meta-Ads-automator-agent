import { z } from 'zod';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load .env from project root
dotenv.config({ path: resolve(__dirname, '../../.env') });

// ============================================
// ZOD SCHEMAS
// ============================================

const OperationModeSchema = z.enum(['MOCK', 'READ_ONLY', 'APPROVAL', 'AUTONOMOUS']);

const MetaConfigSchema = z.object({
  appId: z.string().min(1, 'META_APP_ID is required'),
  appSecret: z.string().min(1, 'META_APP_SECRET is required'),
  accessToken: z.string().min(1, 'META_ACCESS_TOKEN is required'),
  adAccountId: z.string().regex(/^act_\d+$/, 'META_AD_ACCOUNT_ID must be in format act_XXXXXX'),
  apiVersion: z.string().default('v27.0'),
  accountTimezone: z.string().default('Asia/Kolkata'),
});

const BusinessConfigSchema = z.object({
  name: z.string().default('GlowSerum Skincare'),
  vertical: z.string().default('DTC_SKINCARE'),
  targetMarket: z.string().default('India'),
  targetAgeMin: z.number().int().min(13).max(65).default(21),
  targetAgeMax: z.number().int().min(13).max(65).default(40),
  targetGender: z.enum(['ALL', 'MEN', 'WOMEN']).default('ALL'),
});

const CampaignConfigSchema = z.object({
  objective: z.enum(['SALES', 'LEADS', 'TRAFFIC', 'AWARENESS', 'ENGAGEMENT', 'APP_PROMOTES']).default('SALES'),
  optimizationGoal: z.enum(['PURCHASES', 'LEADS', 'LINK_CLICKS', 'IMPRESSIONS', 'REACH', 'VIDEO_VIEWS']).default('PURCHASES'),
  targetCpaPaise: z.number().int().positive().default(50000),
  dailyBudgetPaise: z.number().int().positive().default(200000),
  currency: z.string().length(3).default('INR'),
});

const SafetyConfigSchema = z.object({
  dailySpendCapPaise: z.number().int().positive().default(250000),
  monthlySpendCapPaise: z.number().int().positive().default(7500000),
  maxDailyBudgetChangePct: z.number().int().min(1).max(100).default(20),
  minSpendPaise: z.number().int().positive().default(100000),
  minConversions: z.number().int().positive().default(2),
  minDays: z.number().int().positive().default(3),
  fatigueFrequencyThreshold: z.number().positive().default(2.5),
  fatigueCtrDropPct: z.number().int().positive().max(100).default(30),
  anomalyCpaMultiplier: z.number().positive().default(2.0),
  anomalySpendSpikePct: z.number().int().positive().max(500).default(50),
});

const OperationConfigSchema = z.object({
  mode: OperationModeSchema.default('MOCK'),
  killSwitch: z.boolean().default(false),
});

const NotificationConfigSchema = z.object({
  email: z.string().email().optional(),
  smtpHost: z.string().optional(),
  smtpPort: z.number().int().positive().optional(),
  smtpUser: z.string().optional(),
  smtpPass: z.string().optional(),
  slackWebhookUrl: z.string().url().optional().or(z.literal('')),
});

const DatabaseConfigSchema = z.object({
  path: z.string().default('./data/automator.db'),
  testPath: z.string().default('./data/automator.test.db'),
});

const LoggingConfigSchema = z.object({
  level: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  file: z.string().default('./logs/automator.log'),
});

// ============================================
// MAIN CONFIG SCHEMA
// ============================================

const ConfigSchema = z.object({
  meta: MetaConfigSchema,
  business: BusinessConfigSchema,
  campaign: CampaignConfigSchema,
  safety: SafetyConfigSchema,
  operation: OperationConfigSchema,
  notifications: NotificationConfigSchema,
  database: DatabaseConfigSchema,
  logging: LoggingConfigSchema,
  testing: z.object({
    useTestDatabase: z.boolean().default(false),
  }).optional(),
});

// ============================================
// PARSE AND VALIDATE
// ============================================

function parseEnv(): z.infer<typeof ConfigSchema> {
  const raw = {
    meta: {
      appId: process.env.META_APP_ID,
      appSecret: process.env.META_APP_SECRET,
      accessToken: process.env.META_ACCESS_TOKEN,
      adAccountId: process.env.META_AD_ACCOUNT_ID,
      apiVersion: process.env.META_API_VERSION,
      accountTimezone: process.env.META_ACCOUNT_TIMEZONE,
    },
    business: {
      name: process.env.BUSINESS_NAME,
      vertical: process.env.BUSINESS_VERTICAL,
      targetMarket: process.env.TARGET_MARKET,
      targetAgeMin: process.env.TARGET_AGE_MIN ? parseInt(process.env.TARGET_AGE_MIN, 10) : undefined,
      targetAgeMax: process.env.TARGET_AGE_MAX ? parseInt(process.env.TARGET_AGE_MAX, 10) : undefined,
      targetGender: process.env.TARGET_GENDER,
    },
    campaign: {
      objective: process.env.CAMPAIGN_OBJECTIVE,
      optimizationGoal: process.env.OPTIMIZATION_GOAL,
      targetCpaPaise: process.env.TARGET_CPA_PAISE ? parseInt(process.env.TARGET_CPA_PAISE, 10) : undefined,
      dailyBudgetPaise: process.env.DAILY_BUDGET_PAISE ? parseInt(process.env.DAILY_BUDGET_PAISE, 10) : undefined,
      currency: process.env.CURRENCY,
    },
    safety: {
      dailySpendCapPaise: process.env.DAILY_SPEND_CAP_PAISE ? parseInt(process.env.DAILY_SPEND_CAP_PAISE, 10) : undefined,
      monthlySpendCapPaise: process.env.MONTHLY_SPEND_CAP_PAISE ? parseInt(process.env.MONTHLY_SPEND_CAP_PAISE, 10) : undefined,
      maxDailyBudgetChangePct: process.env.MAX_DAILY_BUDGET_CHANGE_PCT ? parseInt(process.env.MAX_DAILY_BUDGET_CHANGE_PCT, 10) : undefined,
      minSpendPaise: process.env.MIN_SPEND_PAISE ? parseInt(process.env.MIN_SPEND_PAISE, 10) : undefined,
      minConversions: process.env.MIN_CONVERSIONS ? parseInt(process.env.MIN_CONVERSIONS, 10) : undefined,
      minDays: process.env.MIN_DAYS ? parseInt(process.env.MIN_DAYS, 10) : undefined,
      fatigueFrequencyThreshold: process.env.FATIGUE_FREQUENCY_THRESHOLD ? parseFloat(process.env.FATIGUE_FREQUENCY_THRESHOLD) : undefined,
      fatigueCtrDropPct: process.env.FATIGUE_CTR_DROP_PCT ? parseInt(process.env.FATIGUE_CTR_DROP_PCT, 10) : undefined,
      anomalyCpaMultiplier: process.env.ANOMALY_CPA_MULTIPLIER ? parseFloat(process.env.ANOMALY_CPA_MULTIPLIER) : undefined,
      anomalySpendSpikePct: process.env.ANOMALY_SPEND_SPIKE_PCT ? parseInt(process.env.ANOMALY_SPEND_SPIKE_PCT, 10) : undefined,
    },
    operation: {
      mode: process.env.OPERATION_MODE,
      killSwitch: process.env.KILL_SWITCH === 'true',
    },
    notifications: {
      email: process.env.NOTIFICATION_EMAIL,
      smtpHost: process.env.SMTP_HOST,
      smtpPort: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : undefined,
      smtpUser: process.env.SMTP_USER,
      smtpPass: process.env.SMTP_PASS,
      slackWebhookUrl: process.env.SLACK_WEBHOOK_URL,
    },
    database: {
      path: process.env.DB_PATH,
      testPath: process.env.DB_TEST_PATH,
    },
    logging: {
      level: process.env.LOG_LEVEL,
      file: process.env.LOG_FILE,
    },
    testing: {
      useTestDatabase: process.env.USE_TEST_DATABASE === 'true',
    },
  };

  const result = ConfigSchema.safeParse(raw);

  if (!result.success) {
    const errors = result.error.errors.map(e => `${e.path.join('.')}: ${e.message}`).join('\n');
    throw new Error(`Configuration validation failed:\n${errors}`);
  }

  return result.data;
}

// ============================================
// EXPORT SINGLETON
// ============================================

let configInstance: z.infer<typeof ConfigSchema> | null = null;

export function getConfig(): z.infer<typeof ConfigSchema> {
  if (!configInstance) {
    configInstance = parseEnv();
  }
  return configInstance;
}

export function resetConfig(): void {
  configInstance = null;
}

export type Config = z.infer<typeof ConfigSchema>;
export type MetaConfig = z.infer<typeof MetaConfigSchema>;
export type BusinessConfig = z.infer<typeof BusinessConfigSchema>;
export type CampaignConfig = z.infer<typeof CampaignConfigSchema>;
export type SafetyConfig = z.infer<typeof SafetyConfigSchema>;
export type OperationConfig = z.infer<typeof OperationConfigSchema>;
export type NotificationConfig = z.infer<typeof NotificationConfigSchema>;
export type DatabaseConfig = z.infer<typeof DatabaseConfigSchema>;
export type LoggingConfig = z.infer<typeof LoggingConfigSchema>;
export type OperationMode = z.infer<typeof OperationModeSchema>;
const TestingConfigSchema = z.object({
  useTestDatabase: z.boolean().default(false),
});

export type TestingConfig = z.infer<typeof TestingConfigSchema>;