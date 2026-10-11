import { SetMetadata } from '@nestjs/common';
import type { PlanFeature } from '../../modules/plans/plans.config';

export const REQUIRES_FEATURE_KEY = 'requiresPlanFeature';

/**
 * این endpoint فقط برای فروشگاه‌هایی است که پلنشان این امکان را دارد.
 * PlanFeatureGuard (سراسری) آن را بررسی می‌کند و در غیر این صورت 403 با
 * code=PLAN_UPGRADE_REQUIRED برمی‌گرداند. سوپرادمین معاف است.
 */
export const RequiresFeature = (feature: PlanFeature) =>
  SetMetadata(REQUIRES_FEATURE_KEY, feature);
