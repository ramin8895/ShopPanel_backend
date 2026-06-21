import {
  PaymentGateway,
  PaymentRequestInput,
  PaymentRequestResult,
  PaymentVerifyInput,
  PaymentVerifyResult,
} from './payment-gateway.interface';

/**
 * درگاه تستی — برای حالت testMode.
 * مشتری را به یک صفحه‌ی ساده‌ی شبیه‌سازی پرداخت می‌برد (روی خود بک‌اند) که
 * دکمه‌های «پرداخت موفق / ناموفق» دارد. هیچ پول واقعی جابه‌جا نمی‌شود.
 */
export class MockGateway implements PaymentGateway {
  constructor(private readonly baseUrl: string) {}

  async request(input: PaymentRequestInput): Promise<PaymentRequestResult> {
    const authority = 'TEST-' + Math.random().toString(36).slice(2, 12).toUpperCase();
    const paymentUrl = `${this.baseUrl}/api/storefront/payment/mock?orderId=${input.orderId}`;
    return { authority, paymentUrl };
  }

  async verify(_input: PaymentVerifyInput): Promise<PaymentVerifyResult> {
    return { success: true, refId: 'TEST-' + Date.now() };
  }
}
