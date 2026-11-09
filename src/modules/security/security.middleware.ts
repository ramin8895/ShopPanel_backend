import type { NextFunction, Request, Response } from 'express';
import { SecurityService } from './security.service';

/**
 * اولین لایه‌ی بک‌اند: IP بلاک‌شده → ۴۰۳ بدون پردازش؛ مسیر اسکنر → ثبت و ۴۰۴.
 * فایل‌های آپلود از بررسی مسیر معاف‌اند (نام فایل کاربر می‌تواند .zip/.log باشد).
 */
export function securityMiddleware(sec: SecurityService) {
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip;
    if (ip && sec.isBlocked(ip)) {
      sec.noteBlockedHit(ip);
      res.status(403).end();
      return;
    }
    const url = req.originalUrl || req.url || '';
    if (!url.startsWith('/uploads/') && ip) {
      const hit = sec.inspect({
        ip,
        source: 'api',
        path: url,
        host: req.headers.host,
        method: req.method,
        userAgent: req.headers['user-agent'],
      });
      if (hit) {
        res.status(404).json({ statusCode: 404, message: 'Not Found' });
        return;
      }
    }
    next();
  };
}
