// مدیریت سه سرویس با PM2
// نصب: npm i -g pm2
// اجرا: pm2 start deploy/ecosystem.config.js
// ذخیره برای بوت خودکار: pm2 save && pm2 startup
//
// فرض: هر سه ریپو زیر /var/www/calendro/ کلون شده‌اند:
//   /var/www/calendro/saas-store-backend
//   /var/www/calendro/saas-store-frontend   (پنل)
//   /var/www/calendro/storefront-step1       (استورفرانت)

// پورت‌ها: 4100 (API) / 3100 (پنل) / 3101 (استورفرانت)
// این‌ها به‌جای 4000/3000/3001 انتخاب شدند چون پروژه‌ی دیگرِ روی سرور
// از آن پورت‌ها استفاده می‌کند. پورت API از PORT در .env هم خوانده می‌شود.
const BASE = '/var/www/calendro';

module.exports = {
  apps: [
    {
      name: 'calendro-api',
      cwd: `${BASE}/saas-store-backend`,
      script: 'dist/main.js',
      env: { NODE_ENV: 'production', PORT: 4100 },
      instances: 1,
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'calendro-panel',
      cwd: `${BASE}/saas-store-frontend`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3100',
      env: { NODE_ENV: 'production' },
      instances: 1,
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'calendro-storefront',
      cwd: `${BASE}/storefront-step1`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3101',
      env: { NODE_ENV: 'production' },
      instances: 1,
      autorestart: true,
      max_memory_restart: '500M',
    },
  ],
};
