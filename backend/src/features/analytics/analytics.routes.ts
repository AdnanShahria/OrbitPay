import { Hono } from 'hono';
import type { AppContextEnv } from '../../shared/types';
import { authMerchantOrDeviceMiddleware } from '../../shared/middleware';
import { analyticsHistoryQuerySchema, analyticsOverviewQuerySchema } from './analytics.schema';
import { getMerchantAnalyticsHistory, getMerchantAnalyticsOverview } from './analytics.service';

const router = new Hono<AppContextEnv>();

router.use('*', authMerchantOrDeviceMiddleware);

/**
 * GET /api/v1/analytics/overview
 * Multi-month, daily, hourly (peak order time), weekday, provider, and project analytics in Asia/Dhaka.
 */
router.get('/overview', async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const query = analyticsOverviewQuerySchema.parse(c.req.query());
  const effectiveProjectId = c.get('projectAuthScoped') ? c.get('projectId') : query.projectId;

  const data = await getMerchantAnalyticsOverview(db, merchantId, {
    ...query,
    projectId: effectiveProjectId,
  });
  return c.json({ success: true, data });
});

/**
 * GET /api/v1/analytics/history
 * Paginated multi-month transaction history across verified/submitted payments or raw SMS ledger.
 */
router.get('/history', async (c) => {
  const db = c.get('db');
  const merchantId = c.get('merchantId')!;
  const query = analyticsHistoryQuerySchema.parse(c.req.query());
  const effectiveProjectId = c.get('projectAuthScoped') ? c.get('projectId') : query.projectId;

  const data = await getMerchantAnalyticsHistory(db, merchantId, {
    ...query,
    projectId: effectiveProjectId,
  });
  return c.json({ success: true, data });
});

export default router;
