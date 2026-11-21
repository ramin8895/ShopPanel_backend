import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ClsModule } from 'nestjs-cls';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { Request } from 'express';

import configuration from './config/configuration';
import { PrismaModule } from './prisma/prisma.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { ImpersonationGuard } from './common/guards/impersonation.guard';
import { PlanFeatureGuard } from './common/guards/plan-feature.guard';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter';

import { AuthModule } from './modules/auth/auth.module';
import { TenantsModule } from './modules/tenants/tenants.module';
import { ProductsModule } from './modules/products/products.module';
import { DomainsModule } from './modules/domains/domains.module';
import { BrandsModule } from './modules/brands/brands.module';
import { SlidesModule } from './modules/slides/slides.module';
import { MenuModule } from './modules/menu/menu.module';
import { PagesModule } from './modules/pages/pages.module';
import { ReviewsModule } from './modules/reviews/reviews.module';
import { StaffModule } from './modules/staff/staff.module';
import { QuestionsModule } from './modules/questions/questions.module';
import { SmsModule } from './modules/sms/sms.module';
import { CategoriesModule } from './modules/categories/categories.module';
import { OrdersModule } from './modules/orders/orders.module';
import { CustomersModule } from './modules/customers/customers.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { SettingsModule } from './modules/settings/settings.module';
import { UploadsModule } from './modules/uploads/uploads.module';
import { IntegrationsModule } from './modules/integrations/integrations.module';
import { FeedModule } from './modules/feed/feed.module';
import { SecurityModule } from './modules/security/security.module';
import { IranMarketModule } from './modules/iranmarket/iranmarket.module';
import { TorobModule } from './modules/torob/torob.module';
import { StorefrontModule } from './modules/storefront/storefront.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { AdminModule } from './modules/admin/admin.module';
import { ShippingModule } from './modules/shipping/shipping.module';
import { CouponsModule } from './modules/coupons/coupons.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SocialModule } from './modules/social/social.module';
import { HomeSectionsModule } from './modules/home-sections/home-sections.module';
import { AssistantModule } from './modules/assistant/assistant.module';
import { LumiereModule } from './modules/lumiere/lumiere.module';
import { HealthModule } from './modules/health/health.module';
import { SupportChatModule } from './modules/support-chat/support-chat.module';
import { AdminSmsModule } from './modules/admin-sms/admin-sms.module';
import { CampaignsModule } from './modules/campaigns/campaigns.module';
import { InvoicesModule } from './modules/invoices/invoices.module';
import { SeoModule } from './modules/seo/seo.module';
import { PlansModule } from './modules/plans/plans.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { AnnouncementsModule } from './modules/announcements/announcements.module';
import { DigitalModule } from './modules/digital/digital.module';
import { CustomOrdersModule } from './modules/custom-orders/custom-orders.module';
import { OnboardingModule } from './modules/onboarding/onboarding.module';
import { InventoryModule } from './modules/inventory/inventory.module';
import { AccountingModule } from './modules/accounting/accounting.module';
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [configuration],
      envFilePath: '.env',
    }),
    // CLS برای نگه‌داری tenantId در طول lifecycle هر request.
    // tenantId را همان لحظه‌ی ساخت context از هدر x-tenant-id می‌خوانیم،
    // تا قطعاً قبل از هر کوئری Prisma آماده باشد.
    ClsModule.forRoot({
      global: true,
      middleware: {
        mount: true,
        setup: (cls, req: Request) => {
          const tenantId = req.headers['x-tenant-id'];
          if (typeof tenantId === 'string' && tenantId.length > 0) {
            cls.set('tenantId', tenantId);
          }
        },
      },
    }),
    // سقف سراسری نرخ درخواست. nginx حجم را می‌گیرد (deploy/nginx/conf.d/
    // nexcart-limits.conf) و این‌جا سقف معنایی per-endpoint اعمال می‌شود.
    // ⚠️ بدون `app.set('trust proxy', 1)` در main.ts، پشت nginx همه‌ی
    //    درخواست‌ها 127.0.0.1 دیده می‌شوند و سقف بین همه‌ی کاربران مشترک می‌شود.
    ThrottlerModule.forRoot([
      { name: 'default', ttl: 60_000, limit: 120 },
    ]),
    ScheduleModule.forRoot(),
    PrismaModule,
    HealthModule,
    AuthModule,
    TenantsModule,
    ProductsModule,
    DomainsModule,
    BrandsModule,
    SlidesModule,
    MenuModule,
    PagesModule,
    ReviewsModule,
    StaffModule,
    QuestionsModule,
    SmsModule,
    CategoriesModule,
    OrdersModule,
    CustomersModule,
    AnalyticsModule,
    SettingsModule,
    UploadsModule,
    IntegrationsModule,
    FeedModule,
    TorobModule,
    IranMarketModule,
    SecurityModule,
    StorefrontModule,
    SubscriptionsModule,
    AdminModule,
    ShippingModule,
    CouponsModule,
    NotificationsModule,
    SocialModule,
    HomeSectionsModule,
    AssistantModule,
    // یکپارچه‌سازی با لومیر (موتور جست‌وجوی هوشمند کالا)
    LumiereModule,
    // چت پشتیبانی زنده‌ی فروشگاه ↔ مشتری
    SupportChatModule,
    AdminSmsModule,
    // رویداد فروش (تخفیف خودکار بدون کد) + PricingService سراسری
    CampaignsModule,
    // فاکتور رسمی/غیررسمی (HTML چاپی + PDF اختیاری با Chromium)
    InvoicesModule,
    // مرکز سئو (ریدایرکت، ۴۰۴، Web Vitals، بررسی سلامت) + وبلاگ
    SeoModule,
    // پلن‌های شروع/رشد/حرفه‌ای: امکانات و سقف‌ها (سراسری)
    PlansModule,
    // تیکت پشتیبانی فروشنده ↔ پلتفرم
    TicketsModule,
    // اطلاعیه‌ها و اخبار برای فروشنده‌ها (+ پیامک دستی)
    AnnouncementsModule,
    DigitalModule,
    CustomOrdersModule,
    OnboardingModule,
    // انبارداری و حسابداری فروشگاه (پلن حرفه‌ای)
    InventoryModule,
    AccountingModule,
    // ماژول‌های بعدی: UsersModule (admin)
  ],
  providers: [
    // فیلتر سراسری خطا: همه‌ی استثناها را ثبت می‌کند (ErrorLog)
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // ترتیب APP_GUARD ها = ترتیب اجرا. Throttler اول است تا سیل درخواست
    // قبل از کار سنگین bcrypt/JWT رد شود. @Public فقط JwtAuthGuard را دور
    // می‌زند، پس throttler روی مسیرهای عمومی هم اعمال می‌شود — دقیقاً همان
    // چیزی که لازم است، چون هر endpoint قابل‌سوءاستفاده @Public است.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    // JWT به‌صورت سراسری روی همه endpointها (مگر @Public)
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    // امکانات پلن: فقط روی endpointهای دارای @RequiresFeature()
    { provide: APP_GUARD, useClass: PlanFeatureGuard },
    // آخرین گارد: مسیرهای @NoImpersonation() را در حالت جانشینی می‌بندد
    { provide: APP_GUARD, useClass: ImpersonationGuard },
  ],
})
export class AppModule {}
