// قرارداد مشترک همه‌ی درگاه‌های پرداخت (انتزاعی تا بشود درگاه را عوض کرد)

export interface PaymentRequestInput {
  orderId: string;
  amount: number; // به تومان
  description: string;
  callbackUrl: string;
  mobile?: string;
}

export interface PaymentRequestResult {
  authority: string; // شناسه‌ی تراکنش نزد درگاه
  paymentUrl: string; // آدرسی که مشتری برای پرداخت به آن هدایت می‌شود
}

export interface PaymentVerifyInput {
  authority: string;
  amount: number; // به تومان
  /** شناسه‌ی سفارش ثبت‌شده هنگام request؛ اگر درگاه آن را برگرداند باید یکی باشد (زیبال) */
  orderId?: string;
}

export interface PaymentVerifyResult {
  success: boolean;
  refId?: string; // کد رهگیری پرداخت موفق
  /** این تراکنش پیش‌تر تأیید شده بود (verify تکراری) — برای جلوگیری از اعمال دوباره */
  alreadyVerified?: boolean;
}

export interface PaymentGateway {
  request(input: PaymentRequestInput): Promise<PaymentRequestResult>;
  verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult>;
}
