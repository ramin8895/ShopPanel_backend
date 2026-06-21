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
}

export interface PaymentVerifyResult {
  success: boolean;
  refId?: string; // کد رهگیری پرداخت موفق
}

export interface PaymentGateway {
  request(input: PaymentRequestInput): Promise<PaymentRequestResult>;
  verify(input: PaymentVerifyInput): Promise<PaymentVerifyResult>;
}
