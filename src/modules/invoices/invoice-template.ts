import { readFileSync } from 'fs';
import { join } from 'path';
import {
  InvoiceBuyer,
  InvoiceLine,
  InvoiceSeller,
  InvoiceTotals,
} from './invoice.types';
import { faNumber, jalaliDate, numberToPersianWords } from './iran';

export interface InvoiceView {
  kind: 'FORMAL' | 'INFORMAL';
  /** شماره‌ی نمایشی (با پیشوند) — برای غیررسمی همان شماره‌ی سفارش */
  displayNumber: string;
  orderNumber: number;
  date: Date | string;
  seller: InvoiceSeller;
  buyer: Partial<InvoiceBuyer> & { name: string };
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  currency: 'RIAL' | 'TOMAN';
  cancelled?: { at: Date | string; reason?: string | null } | null;
  paymentLabel?: string | null;
  paymentRef?: string | null;
  footerNote?: string | null;
  /** آدرس کامل تصویر مهر (برای PDF باید مطلق باشد) */
  sealUrl?: string | null;
  /** لینک دانلود PDF (فقط در نمای HTML) */
  pdfUrl?: string | null;
  /** فونت داخل HTML جاسازی شود (برای رندر PDF بدون دسترسی شبکه) */
  inlineFonts?: boolean;
  fontBaseUrl?: string;
}

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

let fontCache: { regular: string; bold: string } | null = null;
function inlineFontCss(): string {
  if (!fontCache) {
    const dir = join(process.cwd(), 'assets', 'fonts');
    try {
      fontCache = {
        regular: readFileSync(join(dir, 'iranyekan-regular.woff2')).toString('base64'),
        bold: readFileSync(join(dir, 'iranyekan-bold.woff2')).toString('base64'),
      };
    } catch {
      fontCache = { regular: '', bold: '' };
    }
  }
  if (!fontCache.regular) return '';
  return `@font-face{font-family:'IRANYekan';font-weight:400;src:url(data:font/woff2;base64,${fontCache.regular}) format('woff2')}
@font-face{font-family:'IRANYekan';font-weight:700;src:url(data:font/woff2;base64,${fontCache.bold}) format('woff2')}`;
}

function urlFontCss(base: string): string {
  const b = base.replace(/\/+$/, '');
  return `@font-face{font-family:'IRANYekan';font-weight:400;font-display:swap;src:url(${b}/iranyekan-regular.woff2) format('woff2')}
@font-face{font-family:'IRANYekan';font-weight:700;font-display:swap;src:url(${b}/iranyekan-bold.woff2) format('woff2')}`;
}

function field(label: string, value?: string | null) {
  if (!value) return '';
  return `<div class="f"><span class="k">${esc(label)}:</span> <span class="v">${esc(value)}</span></div>`;
}

export function renderInvoiceHtml(v: InvoiceView): string {
  const mult = v.currency === 'RIAL' ? 10 : 1;
  const unit = v.currency === 'RIAL' ? 'ریال' : 'تومان';
  const m = (n: number) => faNumber(n * mult);
  const formal = v.kind === 'FORMAL';
  const title = formal ? 'صورتحساب فروش کالا و خدمات' : 'فاکتور فروش';
  const t = v.totals;

  const rows = v.lines
    .map(
      (l) => `<tr>
  <td class="c">${faNumber(l.row)}</td>
  <td class="desc"><b>${esc(l.title)}</b>${l.variant ? `<div class="sub">${esc(l.variant)}</div>` : ''}${
        l.sku ? `<div class="sub ltr">SKU: ${esc(l.sku)}</div>` : ''
      }</td>
  <td class="c">${faNumber(l.quantity)}</td>
  <td class="n">${m(l.unitPrice)}</td>
  <td class="n">${m(l.gross)}</td>
  <td class="n">${l.discount ? m(l.discount) : '—'}</td>
  <td class="n">${m(l.net)}</td>
  <td class="n">${l.tax ? m(l.tax) : '—'}</td>
  <td class="n b">${m(l.total)}</td>
</tr>`,
    )
    .join('\n');

  const sellerBox = `
<section class="party">
  <h2>مشخصات فروشنده</h2>
  <div class="grid">
    ${field(v.seller.type === 'COMPANY' ? 'نام شخص حقوقی' : 'نام فروشنده', v.seller.name || v.seller.storeName)}
    ${v.seller.name && v.seller.name !== v.seller.storeName ? field('فروشگاه', v.seller.storeName) : ''}
    ${field('کد اقتصادی', v.seller.economicCode)}
    ${field(v.seller.type === 'COMPANY' ? 'شناسه‌ی ملی' : 'کد ملی', v.seller.nationalId)}
    ${field('شماره‌ی ثبت', v.seller.registrationNumber)}
    ${field('تلفن', v.seller.phone)}
    ${field('کدپستی', v.seller.postalCode)}
    ${field('نشانی', v.seller.address)}
    ${field('وب‌سایت', v.seller.website)}
  </div>
</section>`;

  const b = v.buyer;
  const buyerBox = `
<section class="party">
  <h2>مشخصات خریدار</h2>
  <div class="grid">
    ${field(b.type === 'COMPANY' ? 'نام شخص حقوقی' : 'نام خریدار', b.name)}
    ${field('کد ملی', b.nationalCode)}
    ${field('شناسه‌ی ملی', b.nationalId)}
    ${field('کد اقتصادی', b.economicCode)}
    ${field('شماره‌ی ثبت', b.registrationNumber)}
    ${field('تلفن', b.phone)}
    ${field('کدپستی', b.postalCode)}
    ${field('نشانی', [b.province, b.city, b.address].filter(Boolean).join('، '))}
  </div>
</section>`;

  const totalsRows = [
    ['جمع مبلغ کل', m(t.gross)],
    t.discount ? ['جمع تخفیف', m(t.discount)] : null,
    ['جمع پس از تخفیف', m(t.net)],
    t.tax ? [`مالیات و عوارض ارزش افزوده${t.taxPercent ? ` (${faNumber(t.taxPercent)}٪)` : ''}`, m(t.tax)] : null,
    t.shipping
      ? [`هزینه‌ی ارسال${t.shippingName ? ` (${esc(t.shippingName)})` : ''}`, m(t.shipping)]
      : t.shippingOnDelivery
        ? [`هزینه‌ی ارسال${t.shippingName ? ` (${esc(t.shippingName)})` : ''}`, 'پس‌کرایه — هنگام تحویل']
        : null,
    t.points ? ['کسر امتیاز باشگاه مشتریان', `− ${m(t.points)}`] : null,
  ]
    .filter(Boolean)
    .map((r) => `<tr><th>${r![0]}</th><td class="n">${r![1]}</td></tr>`)
    .join('');

  const fonts = v.inlineFonts ? inlineFontCss() : urlFontCss(v.fontBaseUrl || '/api/public/fonts');

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)} ${esc(v.displayNumber)} — ${esc(v.seller.storeName)}</title>
<style>
${fonts}
@page{size:A4;margin:12mm}
*{box-sizing:border-box}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:'IRANYekan',Tahoma,sans-serif;color:#18181b;background:#f4f4f5;font-size:12px;line-height:1.7}
.sheet{max-width:210mm;margin:16px auto;background:#fff;padding:14mm 12mm;box-shadow:0 2px 20px rgba(0,0,0,.06);position:relative}
header.top{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;border-bottom:2px solid #18181b;padding-bottom:10px;margin-bottom:12px}
h1{font-size:18px;margin:0;font-weight:700}
.meta{font-size:11.5px;text-align:left;direction:rtl;min-width:170px}
.meta div{display:flex;justify-content:space-between;gap:12px}
.meta b{font-weight:700}
.badge{display:inline-block;margin-top:4px;padding:2px 10px;border:1px solid #18181b;border-radius:999px;font-size:11px}
.party{border:1px solid #d4d4d8;border-radius:6px;margin-bottom:10px;overflow:hidden}
.party h2{margin:0;font-size:12px;background:#f4f4f5;padding:5px 10px;border-bottom:1px solid #d4d4d8;font-weight:700}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:2px 14px;padding:7px 10px}
.f .k{color:#52525b}
.f .v{font-weight:700}
table.items{width:100%;border-collapse:collapse;margin-top:6px;font-size:11px}
table.items th,table.items td{border:1px solid #d4d4d8;padding:5px 6px;vertical-align:top}
table.items thead th{background:#f4f4f5;font-weight:700;white-space:nowrap}
td.c{text-align:center}
td.n{text-align:left;direction:ltr;white-space:nowrap;font-variant-numeric:tabular-nums}
td.b{font-weight:700}
td.desc{min-width:150px}
.sub{color:#52525b;font-size:10.5px}
.ltr{direction:ltr;text-align:right}
.bottom{display:grid;grid-template-columns:1fr 280px;gap:14px;margin-top:10px;align-items:start}
table.totals{width:100%;border-collapse:collapse}
table.totals th,table.totals td{border:1px solid #d4d4d8;padding:5px 8px;font-size:11.5px}
table.totals th{text-align:right;background:#fafafa;font-weight:400}
tr.pay th,tr.pay td{background:#18181b;color:#fff;font-weight:700;font-size:12.5px}
.words{border:1px dashed #a1a1aa;border-radius:6px;padding:8px 10px}
.words b{display:block;margin-top:2px}
.sign{display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:22px}
.sign div{border-top:1px solid #a1a1aa;padding-top:6px;text-align:center;color:#52525b;min-height:70px;position:relative}
.sign img{max-height:80px;max-width:140px;position:absolute;top:8px;left:50%;transform:translateX(-50%);opacity:.9}
.note{margin-top:12px;color:#52525b;font-size:11px;white-space:pre-line}
.void{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.void span{font-size:72px;font-weight:700;color:rgba(220,38,38,.18);transform:rotate(-24deg);border:6px solid rgba(220,38,38,.18);padding:4px 30px;border-radius:12px}
.voidmsg{margin:0 0 10px;padding:8px 10px;border:1px solid #fecaca;background:#fef2f2;color:#b91c1c;border-radius:6px}
.toolbar{max-width:210mm;margin:16px auto 0;display:flex;gap:8px;justify-content:flex-end;padding:0 4px}
.toolbar a,.toolbar button{font:inherit;font-size:13px;padding:8px 16px;border-radius:8px;border:1px solid #18181b;background:#18181b;color:#fff;cursor:pointer;text-decoration:none}
.toolbar .ghost{background:#fff;color:#18181b}
@media (max-width:720px){.grid{grid-template-columns:1fr 1fr}.bottom{grid-template-columns:1fr}.sheet{padding:16px;margin:8px}table.items{font-size:10px}}
@media print{body{background:#fff}.sheet{box-shadow:none;margin:0;max-width:none;padding:0}.toolbar{display:none}}
</style>
</head>
<body>
${
  v.inlineFonts
    ? ''
    : `<div class="toolbar">
  ${v.pdfUrl ? `<a class="ghost" href="${esc(v.pdfUrl)}">دانلود PDF</a>` : ''}
  <button type="button" onclick="window.print()">چاپ / ذخیره به PDF</button>
</div>`
}
<main class="sheet">
${v.cancelled ? '<div class="void" aria-hidden="true"><span>باطل شد</span></div>' : ''}
<header class="top">
  <div>
    <h1>${esc(title)}</h1>
    <div class="badge">${formal ? 'رسمی' : 'غیررسمی'}</div>
  </div>
  <div class="meta">
    <div><span>شماره${formal ? '‌ی فاکتور' : '‌ی سفارش'}:</span><b>${esc(v.displayNumber)}</b></div>
    ${formal ? `<div><span>شماره‌ی سفارش:</span><b>${faNumber(v.orderNumber)}</b></div>` : ''}
    <div><span>تاریخ:</span><b>${esc(jalaliDate(v.date))}</b></div>
    ${v.paymentLabel ? `<div><span>پرداخت:</span><b>${esc(v.paymentLabel)}</b></div>` : ''}
    ${v.paymentRef ? `<div><span>کد پیگیری:</span><b>${esc(v.paymentRef)}</b></div>` : ''}
  </div>
</header>
${
  v.cancelled
    ? `<p class="voidmsg">این فاکتور در تاریخ ${esc(jalaliDate(v.cancelled.at))} ابطال شده است${
        v.cancelled.reason ? ` — ${esc(v.cancelled.reason)}` : ''
      }.</p>`
    : ''
}
${sellerBox}
${buyerBox}
<table class="items">
  <thead><tr>
    <th>ردیف</th><th>شرح کالا یا خدمت</th><th>تعداد</th><th>مبلغ واحد</th><th>مبلغ کل</th><th>تخفیف</th><th>مبلغ پس از تخفیف</th><th>مالیات و عوارض</th><th>جمع کل</th>
  </tr></thead>
  <tbody>
${rows}
  </tbody>
</table>
<div class="bottom">
  <div>
    <div class="words">مبلغ قابل پرداخت به حروف:<b>${esc(numberToPersianWords(t.payable * mult))} ${unit}</b></div>
    ${t.couponCode ? `<p class="note">کد تخفیف: ${esc(t.couponCode)}</p>` : ''}
    ${v.footerNote ? `<p class="note">${esc(v.footerNote)}</p>` : ''}
  </div>
  <table class="totals">
    ${totalsRows}
    <tr class="pay"><th>مبلغ قابل پرداخت (${unit})</th><td class="n">${m(t.payable)}</td></tr>
  </table>
</div>
${
  formal
    ? `<div class="sign">
  <div>مهر و امضای فروشنده${v.sealUrl ? `<img src="${esc(v.sealUrl)}" alt="">` : ''}</div>
  <div>مهر و امضای خریدار</div>
</div>`
    : ''
}
<p class="note">کلیه‌ی مبالغ به ${unit} است.</p>
</main>
</body>
</html>`;
}
