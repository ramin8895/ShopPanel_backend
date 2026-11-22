import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { PrismaService } from '../../prisma/prisma.service';
import { expandCategories } from '../campaigns/pricing';

/** How far back to look for sale events that just started/ended. Slightly more than the cron period so a slow run never misses one. */
const LOOKBACK_MS = 7 * 60 * 1000;

/**
 * Sale prices change when a campaign starts or ends, but nothing writes to the
 * product rows at that moment, so Lumiere's incremental sync (cursor on
 * `updatedAt`) would not see the new price until the hourly full pass.
 *
 * Every 5 minutes this touches `updatedAt` of the products a just-started or
 * just-ended campaign applies to, so the next incremental sync picks them up.
 * Stores that switched Lumiere off are skipped.
 *
 * Side effect (accepted): `updatedAt` also feeds Torob's `date_updated` and the
 * sitemap, which is correct here because the price really did change.
 */
@Injectable()
export class LumiereCampaignScheduler {
  private readonly logger = new Logger(LumiereCampaignScheduler.name);
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  @Cron('*/5 * * * *')
  async touchProductsOfChangedCampaigns(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.run(new Date());
    } catch (error) {
      this.logger.warn(`campaign touch failed: ${(error as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async run(now: Date): Promise<number> {
    const since = new Date(now.getTime() - LOOKBACK_MS);

    const campaigns = await this.prisma.campaign.findMany({
      where: {
        isActive: true,
        OR: [
          { startsAt: { gt: since, lte: now } },
          { endsAt: { gt: since, lte: now } },
        ],
      },
    });
    if (campaigns.length === 0) return 0;

    const tenantIds = [...new Set(campaigns.map((c) => c.tenantId))];
    const optedOut = await this.prisma.integration.findMany({
      where: {
        type: 'LUMIERE',
        tenantId: { in: tenantIds },
        config: { path: ['enabled'], equals: false },
      },
      select: { tenantId: true },
    });
    const skip = new Set(optedOut.map((i) => i.tenantId));

    let touched = 0;
    for (const campaign of campaigns) {
      if (skip.has(campaign.tenantId)) continue;

      let scope: Record<string, unknown>;
      switch (campaign.scope) {
        case 'ALL':
          scope = {};
          break;
        case 'CATEGORIES': {
          const categories = await this.prisma.category.findMany({
            where: { tenantId: campaign.tenantId },
            select: { id: true, parentId: true },
          });
          scope = {
            categoryId: {
              in: [...expandCategories(campaign.categoryIds, categories)],
            },
          };
          break;
        }
        case 'BRANDS':
          scope = { brandId: { in: campaign.brandIds } };
          break;
        case 'PRODUCTS':
          scope = { id: { in: campaign.productIds } };
          break;
        default:
          continue;
      }

      const result = await this.prisma.product.updateMany({
        where: { tenantId: campaign.tenantId, deletedAt: null, ...scope },
        data: { updatedAt: new Date() },
      });
      touched += result.count;
    }

    if (touched > 0) {
      this.logger.log(
        `touched ${touched} products for ${campaigns.length} changed campaigns`,
      );
    }
    return touched;
  }
}
