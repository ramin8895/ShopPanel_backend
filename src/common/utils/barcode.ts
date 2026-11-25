const FA = '۰۱۲۳۴۵۶۷۸۹';
const AR = '٠١٢٣٤٥٦٧٨٩';

/**
 * Normalises a barcode typed by a seller: Persian/Arabic digits to Latin,
 * spaces and hyphens removed, empty string to null (clears the field).
 * Non-string/number input is returned untouched so the validator rejects it.
 */
export function normalizeBarcode(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string' && typeof value !== 'number') return value;
  const latin = String(value)
    .replace(/[۰-۹]/g, (d) => String(FA.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)))
    .replace(/[\s-]/g, '');
  return latin === '' ? null : latin;
}
