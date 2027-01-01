import { z } from 'zod';
import { MFS_PROVIDERS } from '../../db/schema';

export const ANALYTICS_PERIODS = [
  'this_month',
  'last_month',
  'last_30d',
  'last_90d',
  'all_time',
  'month',
] as const;

export const analyticsOverviewQuerySchema = z.object({
  period: z.enum(ANALYTICS_PERIODS).default('this_month'),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'Month must be YYYY-MM')
    .optional(),
  projectId: z.string().trim().min(1).optional(),
});

export type AnalyticsOverviewQuery = z.infer<typeof analyticsOverviewQuerySchema>;

export const analyticsHistoryQuerySchema = z.object({
  source: z.enum(['payments', 'sms']).default('payments'),
  period: z.enum(ANALYTICS_PERIODS).default('all_time'),
  month: z
    .string()
    .regex(/^\d{4}-\d{2}$/, 'Month must be YYYY-MM')
    .optional(),
  status: z.string().trim().optional(),
  provider: z.enum(MFS_PROVIDERS).optional(),
  projectId: z.string().trim().optional(),
  search: z.string().trim().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).default(0),
});

export type AnalyticsHistoryQuery = z.infer<typeof analyticsHistoryQuerySchema>;
