/**
 * User.email یکتا و اجباری است ولی فروشنده‌ها فقط با موبایل وارد می‌شوند؛
 * برایشان یک ایمیل جایگزینِ ساختگی ساخته می‌شود (هیچ‌جا به آن ایمیل نمی‌رود).
 */
export function sellerPlaceholderEmail(phone: string, platformDomain = 'nexcart.ir') {
  return `${phone}@sellers.${platformDomain}`;
}

export function isPlaceholderEmail(email: string) {
  return /@sellers\./.test(email);
}
