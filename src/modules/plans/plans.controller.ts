import { Controller, Get } from '@nestjs/common';
import { Public } from '../../common/decorators/auth.decorators';
import { PLAN_FEATURES, PLAN_SLUGS, PLANS, planPackages, saleInfo } from './plans.config';

@Controller('plans')
export class PlansController {
  /** کاتالوگ عمومی پلن‌ها (برای پنل فروشنده، پنل ادمین و لندینگ) */
  @Public()
  @Get()
  catalog() {
    return {
      features: PLAN_FEATURES,
      sale: saleInfo(),
      plans: PLAN_SLUGS.map((slug) => {
        const p = PLANS[slug];
        return {
          slug: p.slug,
          name: p.name,
          rank: p.rank,
          features: p.features,
          limits: p.limits,
          highlights: p.highlights,
          packages: planPackages(slug),
        };
      }),
    };
  }
}
