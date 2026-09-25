import { Request, Response } from 'express';
import { Observable } from 'rxjs';

export interface SseMessage {
  event: string;
  data: unknown;
}

const HEARTBEAT_MS = 25_000;

/**
 * یک پاسخ Server-Sent Events باز می‌کند و رویدادهای source را روی آن می‌نویسد.
 *
 * چرا SSE و نه WebSocket: جهت داده عملاً یک‌طرفه است (ارسال پیام همان POST
 * معمولی است)، هیچ وابستگی جدیدی نمی‌خواهد و از همان مسیر HTTP و گاردهای
 * موجود (JWT، TenantOwnership، Throttler) عبور می‌کند.
 *
 * چرا @Sse() خود Nest نه: این‌جا کنترل هدرها لازم است —
 *  - `Cache-Control: no-transform` تا middleware ی compression پاسخ را بافر نکند
 *  - `X-Accel-Buffering: no` تا nginx هم بافر نکند (حتی بی‌تغییر کانفیگ)
 * و ضربان هر ۲۵ ثانیه تا proxy_read_timeout پیش‌فرض nginx (۶۰s) اتصال را نبندد.
 */
export function openSseStream(
  req: Request,
  res: Response,
  source: Observable<SseMessage>,
  initial: SseMessage[] = [],
  onClose?: () => void,
) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let closed = false;
  const write = (chunk: string) => {
    if (closed) return;
    try {
      res.write(chunk);
    } catch {
      cleanup();
    }
  };
  const send = (m: SseMessage) =>
    write(`event: ${m.event}\ndata: ${JSON.stringify(m.data)}\n\n`);

  // کلاینت بعد از قطع اتصال این‌قدر صبر کند (کلاینت ما backoff خودش را دارد)
  write('retry: 5000\n\n');
  initial.forEach(send);

  const sub = source.subscribe({
    next: send,
    error: () => cleanup(),
  });
  const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS);

  function cleanup() {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    sub.unsubscribe();
    onClose?.();
    if (!res.writableEnded) res.end();
  }

  req.on('close', cleanup);
  res.on('error', cleanup);
}
