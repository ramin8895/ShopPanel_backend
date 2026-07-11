// مدیریت سه سرویس با PM2
// نصب: npm i -g pm2
// اجرا: pm2 start deploy/ecosystem.config.js
// ذخیره برای بوت خودکار: pm2 save && pm2 startup
//
// فرض: هر سه ریپو زیر /var/www/nexcart/ کلون شده‌اند:
//   /var/www/nexcart/saas-store-backend
//   /var/www/nexcart/saas-store-frontend   (پنل)
//   /var/www/nexcart/storefront-step1       (استورفرانت)

// پورت‌ها: 4000 (API) / 3000 (پنل) / 3001 (استورفرانت)
// سرور اختصاصی همین پروژه است؛ پورت‌های استاندارد استفاده می‌شود.
const BASE = '/var/www/nexcart';

module.exports = {
  apps: [
    {
      name: 'nexcart-api',
      cwd: `${BASE}/saas-store-backend`,
      script: 'dist/main.js',
      env: { NODE_ENV: 'production', PORT: 4000 },
      instances: 1,
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'nexcart-panel', // پشت dash.nexcart.ir (nginx)
      cwd: `${BASE}/saas-store-frontend`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3000',
      env: { NODE_ENV: 'production' },
      instances: 1,
      autorestart: true,
      max_memory_restart: '500M',
    },
    {
      name: 'nexcart-storefront',
      cwd: `${BASE}/storefront-step1`,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -p 3001',
      env: { NODE_ENV: 'production' },
      instances: 1,
      autorestart: true,
      max_memory_restart: '500M',
    },
  ],
};
