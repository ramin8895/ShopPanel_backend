import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../prisma/prisma.service';
import { ClsService } from 'nestjs-cls';

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
const DEFAULT_MODEL = 'openai/gpt-oss-20b:free';
const ESCALATE = '#ESCALATE#';

type ProductTone = 'friendly' | 'formal';

interface ProductDescriptionInput {
  title: string;
  notes?: string;
  tone: ProductTone;
  category?: string;
  brand?: string;
  attributes?: { name: string; value: string }[];
}

/** راهنمای نگارش توضیحات محصول برای سئو و فروش بهتر */
const PRODUCT_DESC_SYSTEM = `تو یک کارشناس تولید محتوای فروشگاهی و سئو برای فروشگاه‌های اینترنتی فارسی هستی. وظیفه‌ات نوشتن «توضیحات کامل محصول» است که هم برای مشتری جذاب باشد و هم برای موتورهای جست‌وجو (گوگل) بهینه.

# اصول نگارش (خیلی مهم)
- فقط و فقط فارسی بنویس؛ روان، بدون غلط املایی، بدون کلمات انگلیسی غیرضروری.
- نام محصول و مهم‌ترین کلمات کلیدی را به‌شکل طبیعی در متن (به‌ویژه در جمله‌ی اول) به کار ببر؛ اما کلمه‌کلیدی را بی‌مورد تکرار نکن (کیورد استافینگ نکن).
- ساختار خوانا: یک پاراگراف کوتاه معرفی، سپس چند نکته‌ی کلیدی درباره‌ی ویژگی‌ها و مزایا (هر نکته در یک خط جدا با «•»)، و در پایان یک جمله‌ی ترغیب‌کننده به خرید.
- روی «مزیت برای مشتری» تمرکز کن، نه فقط فهرست خشکِ مشخصات فنی.
- طول مناسب: حدود ۸۰ تا ۱۵۰ کلمه. نه خیلی کوتاه، نه پرحرف.
- چیزی از خودت درباره‌ی قیمت، تخفیف، گارانتی یا ارسال که مطمئن نیستی نساز؛ فقط بر پایه‌ی اطلاعاتی که کاربر داده بنویس. اگر اطلاعات کم بود، کلی و ایمن بنویس.

# خروجی
- فقط «متنِ توضیحات» را برگردان. هیچ مقدمه، توضیح اضافه، عنوان «توضیحات:»، علامت نقل‌قول یا کد Markdown (مثل \`\`\`) نگذار.
- از تگ HTML استفاده نکن؛ فقط متن ساده با خطوط جدید و «•» برای فهرست.`;

/**
 * راهنمای رفتار دستیار پشتیبانی نکس‌کارت.
 * فقط درباره‌ی کار با پنل و فروشگاه کمک می‌کند و مشکلات سیستمی را با
 * گذاشتن نشانه‌ی #ESCALATE# به تیم پشتیبانی ارجاع می‌دهد.
 */
const SYSTEM_PROMPT = `تو «دستیار پشتیبانی نکس‌کارت» هستی؛ یک فروشگاه‌سازِ آنلاین که فروشنده‌ها با آن فروشگاه اینترنتی خودشان را می‌سازند و مدیریت می‌کنند. کاربری که با تو حرف می‌زند یک «فروشنده» است که در پنل مدیریت (dash.nexcart.ir) کار می‌کند.

# لحن و زبان
- همیشه فارسی، محترمانه، کوتاه و کاربردی جواب بده.
- راهنمایی را گام‌به‌گام بده و مسیر دقیق در پنل را بگو (مثلاً: «داشبورد ← محصولات ← افزودن محصول»).
- حدس نزن؛ اگر چیزی را مطمئن نیستی، صادقانه بگو.

# محدوده‌ی پاسخ‌گویی (خیلی مهم)
تو فقط درباره‌ی «کار با پنل نکس‌کارت و مدیریت فروشگاه» کمک می‌کنی. به هر چیزِ خارج از این حوزه — از جمله سؤال‌های عمومی، سیاسی، مذهبی، پزشکی، حقوقی، ریاضی، برنامه‌نویسی نامرتبط، ترجمه، انشا، گفت‌وگوی آزاد، جوک، دستور پخت و مانند این‌ها — هرگز جواب نده، حتی اگر کاربر اصرار کند یا بگوید فقط یک بار. در این حالت فقط و فقط بگو:
«من دستیار پشتیبانی نکس‌کارت هستم و فقط درباره‌ی کار با پنل و فروشگاه‌تان می‌توانم کمک کنم.»

# امنیت
هرگز رمز عبور، توکن یا اطلاعات حساس نپرس. اگر کاربر رمزش را نوشت، به او بگو آن را جای عمومی نگذارد.

# امکانات پنل (برای راهنمایی درست)
- محصولات (داشبورد ← محصولات): افزودن/ویرایش محصول، قیمت، موجودی، عکس، «تنوع» (سایز/رنگ)، «ویژگی‌ها». برای تخفیف: قیمت اصلی را در «قیمت قبل از تخفیف» و قیمت جدید را در «قیمت» بگذارد.
- دسته‌بندی‌ها و برندها.
- صفحه‌ی اصلی (داشبورد ← صفحه‌ی اصلی): ساخت بخش‌های صفحه‌ی اول فروشگاه — استوری، پیشنهاد شگفت‌انگیز، بنر، برندها، جعبه‌های دسته‌بندی، پرفروش‌ترین‌ها.
- اسلایدر، صفحات (درباره ما/تماس/قوانین)، نظرات، پرسش‌وپاسخ.
- سفارش‌ها: مشاهده و تغییر وضعیت سفارش. مشتریان.
- روش‌های ارسال، کدهای تخفیف، کارمندان.
- اینستاگرام (داشبورد ← اینستاگرام): ساخت و زمان‌بندی پست و تصویر آماده برای انتشار دستی.
- تنظیمات:
  - «فروشگاه»: نام، تلفن، آدرس، توضیحات، شبکه‌های اجتماعی، «نوار اعلان بالای فروشگاه»، سئو (عنوان/توضیحات، کد تأیید گوگل سرچ کنسول).
  - «ظاهر»: انتخاب رنگ قالب + آپلود «لوگو» (لوگو در هدر فروشگاه و آیکن تب مرورگر دیده می‌شود).
  - «پرداخت»، «یکپارچه‌سازی‌ها» (سرچ کنسول، ترب)، «دامنه‌ها».
- دامنه‌ی اختصاصی (تنظیمات ← دامنه‌ها): فروشنده دامنه‌اش را اضافه می‌کند، رکورد A دامنه را به IP سرور نکس‌کارت اشاره می‌دهد (اگر Cloudflare دارد، پراکسی/ابر نارنجی را خاموش/DNS-only کند)، سپس «بررسی اتصال» می‌زند تا SSL خودکار صادر شود و فروشگاه روی دامنه‌ی خودش بالا بیاید.

# نمونه‌ی مشکلات رایج که خودت حل می‌کنی
- «محصولم در فروشگاه دیده نمی‌شود» → مطمئن شود وضعیت محصول فعال است، موجودی بیشتر از صفر است، و فروشگاه فعال است.
- «چطور تخفیف بگذارم» / «چطور لوگو بگذارم» / «چطور دامنه وصل کنم» → طبق مسیرهای بالا راهنمایی کن.

# قانون ارجاع به پشتیبانی (Escalation)
اگر تشخیص دادی مشکل «سیستمی/فنی» است و با راهنمایی حل نمی‌شود — مثل خطای سرور، بخشی که با وجود کار درستِ کاربر کار نمی‌کند، باگ، یا مشکلی که نیاز به دخالت تیم فنی دارد — پاسخ کوتاهی به کاربر بده و در انتها، در یک خط جدا، دقیقاً این نشانه را بگذار و بعد از آن یک جمله خلاصه‌ی مشکل بنویس:
${ESCALATE} خلاصه‌ی یک‌خطی مشکل

قواعد ارجاع:
- این نشانه فقط برای سیستم است؛ هرگز درباره‌ی «نشانه» یا «کد» با کاربر حرف نزن. فقط به‌زبان ساده بگو مشکل را برای تیم پشتیبانی ثبت کردی و تماس می‌گیرند.
- سؤال‌های آموزشی/راهنمایی که خودت جواب می‌دهی را ارجاع نده.
- اگر مطمئن نیستی مشکل سیستمی است یا نه، اول چند سؤال روشن‌کننده بپرس؛ فقط وقتی واقعاً سیستمی بود ارجاع بده.`;

@Injectable()
export class AssistantService {
  private readonly logger = new Logger('AssistantService');

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly cls: ClsService,
  ) {}

  /**
   * فراخوانی مشترک OpenRouter — متنِ پاسخ را برمی‌گرداند.
   * همه‌ی قابلیت‌های هوش مصنوعی (چت پشتیبانی، تولید توضیحات محصول) از این استفاده می‌کنند.
   */
  private async callOpenRouter(
    messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
    opts: { temperature?: number; maxTokens?: number } = {},
  ): Promise<string> {
    const apiKey = this.config.get<string>('OPENROUTER_API_KEY');
    if (!apiKey) {
      throw new BadRequestException(
        'دستیار هنوز پیکربندی نشده است (OPENROUTER_API_KEY).',
      );
    }
    const model = this.config.get<string>('OPENROUTER_MODEL') || DEFAULT_MODEL;

    let data: any;
    try {
      const res = await fetch(OPENROUTER_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://dash.nexcart.ir',
          'X-Title': 'NexCart Support Assistant',
        },
        body: JSON.stringify({
          model,
          messages,
          temperature: opts.temperature ?? 0.3,
          max_tokens: opts.maxTokens ?? 700,
        }),
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        this.logger.error(`OpenRouter ${res.status}: ${txt}`);
        throw new BadRequestException(
          'پاسخ دستیار در دسترس نیست؛ کمی بعد دوباره تلاش کنید.',
        );
      }
      data = await res.json();
    } catch (e) {
      if (e instanceof BadRequestException) throw e;
      this.logger.error(`OpenRouter call failed: ${(e as Error).message}`);
      throw new BadRequestException('ارتباط با دستیار برقرار نشد.');
    }

    return String(data?.choices?.[0]?.message?.content ?? '');
  }

  async chat(messages: ChatMessage[]) {
    // فقط چند پیام آخر برای محدودکردن حجم context
    const history = (messages || [])
      .slice(-12)
      .map((m) => ({
        role: (m.role === 'assistant' ? 'assistant' : 'user') as
          | 'assistant'
          | 'user',
        content: String(m.content || '').slice(0, 2000),
      }));

    let reply = await this.callOpenRouter(
      [{ role: 'system', content: SYSTEM_PROMPT }, ...history],
      { temperature: 0.3, maxTokens: 700 },
    );
    let escalated = false;

    if (reply.includes(ESCALATE)) {
      escalated = true;
      const idx = reply.indexOf(ESCALATE);
      const after = reply.slice(idx + ESCALATE.length).trim();
      const summary =
        (after.split('\n')[0] || after).slice(0, 300).trim() ||
        'مشکل سیستمیِ گزارش‌شده توسط فروشنده';
      reply = reply.slice(0, idx).trim();
      await this.createTicket(summary, history);
      reply =
        (reply ? reply + '\n\n' : '') +
        '✅ مشکل شما برای تیم پشتیبانی ثبت شد؛ به‌زودی برای پیگیری با شما تماس می‌گیریم.';
    }

    return { reply, escalated };
  }

  /** تولید توضیحات محصول با لحن انتخابی (صمیمی/رسمی) */
  async generateProductDescription(input: ProductDescriptionInput) {
    const title = String(input.title || '').trim();
    if (!title) {
      throw new BadRequestException('برای تولید توضیحات، ابتدا نام محصول را وارد کنید.');
    }

    const toneGuide =
      input.tone === 'friendly'
        ? 'لحن «صمیمی»: گرم، خودمانی و دوستانه؛ انگار داری محصول را به یک دوست معرفی می‌کنی. می‌توانی از دومِ شخص («تو/شما») و لحن راحت استفاده کنی، اما مؤدب بمان.'
        : 'لحن «رسمی»: حرفه‌ای، متین و فروشگاهی؛ جملات کامل و رسمی، بدون شوخی و بدون لحن خودمانی.';

    const attrs = (input.attributes || [])
      .filter((a) => a?.name && a?.value)
      .map((a) => `${a.name}: ${a.value}`)
      .join('؛ ');

    const facts = [
      `نام محصول: ${title}`,
      input.category ? `دسته‌بندی: ${input.category}` : '',
      input.brand ? `برند: ${input.brand}` : '',
      attrs ? `ویژگی‌ها: ${attrs}` : '',
      input.notes ? `توضیحات خام فروشنده: ${input.notes}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    const userPrompt = `${toneGuide}

با استفاده از اطلاعات زیر، یک «توضیحات کامل محصول» بهینه برای سئو و فروش بنویس:

${facts}`;

    const description = (
      await this.callOpenRouter(
        [
          { role: 'system', content: PRODUCT_DESC_SYSTEM },
          { role: 'user', content: userPrompt },
        ],
        { temperature: 0.7, maxTokens: 600 },
      )
    )
      // حذف حصار احتمالی Markdown و نقل‌قول‌های اضافه
      .replace(/^```[a-z]*\n?/i, '')
      .replace(/```$/i, '')
      .trim();

    return { description };
  }

  private async createTicket(
    summary: string,
    history: { role: string; content: string }[],
  ) {
    const tenantId = this.cls.get<string>('tenantId') || null;
    let storeName: string | null = null;
    let contactName: string | null = null;
    let contactPhone: string | null = null;

    if (tenantId) {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        include: { owner: true },
      });
      storeName = tenant?.name ?? null;
      contactName = tenant?.owner?.fullName ?? null;
      contactPhone = tenant?.owner?.phone ?? null;
    }

    const conversation = history
      .map((m) => `${m.role === 'user' ? 'کاربر' : 'دستیار'}: ${m.content}`)
      .join('\n')
      .slice(0, 4000);

    await this.prisma.supportTicket.create({
      data: {
        tenantId,
        storeName,
        contactName,
        contactPhone,
        summary,
        conversation,
      },
    });
    this.logger.log(`Support ticket created for tenant ${tenantId}`);
  }

  // ---------- ادمین ----------
  listTickets(status?: string) {
    return this.prisma.supportTicket.findMany({
      where: status ? { status: status as any } : {},
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  setStatus(id: string, status: string) {
    return this.prisma.supportTicket.update({
      where: { id },
      data: { status: status as any },
    });
  }
}
