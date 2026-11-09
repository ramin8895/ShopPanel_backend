/**
 * تشخیص مسیرهای اسکنر (آسیب‌پذیری‌یاب‌ها) — مرجع واحد.
 * همین فایل عیناً در استورفرانت و پنل هم کپی شده (sf/src/lib/scanner-paths.ts و
 * fe/src/lib/scanner-paths.ts)؛ هر تغییر را در هر سه جا بده.
 *
 * هیچ کاربر واقعی /.env یا /wp-login.php را نمی‌خواهد، پس این مسیرها شاهد قوی‌اند.
 * وزن ۵ = قطعی (فوراً بلاک)، وزن ۱ = مشکوک (باید چند بار تکرار شود).
 * این فایل هیچ import ای ندارد تا در Edge runtime (middleware نکست) هم اجرا شود.
 */
export interface ScannerHit {
  rule: string;
  weight: number;
}

/** مسیر خام → حالت نرمال: بدون query، چندلایه decode، یکسان‌سازی / و ./ و حروف کوچک */
export function normalizePath(raw: string): string {
  let p = raw.split('?')[0].split('#')[0];
  for (let i = 0; i < 3; i++) {
    try {
      const d = decodeURIComponent(p);
      if (d === p) break;
      p = d;
    } catch {
      break;
    }
  }
  return p;
}

function collapse(p: string): string {
  return p
    .replace(/\\/g, '/')
    .replace(/;[^/]*/g, '') // /.env;.js
    .replace(/\/(\.\/)+/g, '/')
    .replace(/\/{2,}/g, '/')
    .toLowerCase();
}

const RULES: { rule: string; weight: number; re: RegExp; raw?: boolean }[] = [
  // روی مسیر decode‌شده‌ی خام (قبل از یکسان‌سازی)
  { rule: 'traversal', weight: 5, raw: true, re: /(\.\.[/\\]|[/\\]\.\.(?:[/\;]|$)|%00|\x00)/ },
  { rule: 'system-file', weight: 5, raw: true, re: /(etc\/passwd|etc\/shadow|proc\/self|win\.ini|boot\.ini|\$\{jndi:)/i },

  { rule: 'dotenv', weight: 5, re: /(^|\/)(\.env[^/]*|[\w.-]*\.env(\.[\w-]+)?)$/ },
  {
    rule: 'dotfile',
    weight: 5,
    re: /(^|\/)\.(git|svn|hg|aws|ssh|npmrc|htpasswd|htaccess|ds_store|dockerenv|bash_history|vscode|idea|gitignore|gitlab-ci\.yml|travis\.yml|docker|kube)(\/|$)/,
  },
  { rule: 'wordpress', weight: 5, re: /(^|\/)(wp-(admin|content|includes|login|json|config)|xmlrpc\.php|wordpress)(\/|\.php|$)/ },
  { rule: 'phpinfo', weight: 5, re: /phpinfo|phpmyadmin|(^|\/)(pma|adminer)(\.php|\/|$)/ },
  { rule: 'php', weight: 2, re: /\.(php\d?|phtml|asp|aspx|jsp|cgi)(\.\w+)?(\/|$)/ },
  {
    rule: 'infra',
    weight: 2,
    re: /(^|\/)(cgi-bin|actuator|server-status|server-info|_profiler|_ignition|telescope|phpunit|vendor\/|jenkins|manager\/html|boaform|hnap1|autodiscover|geoserver|solr\/|jmx-console|\.well-known\/(security|pki-validation)\.)/,
  },
  { rule: 'docs', weight: 1, re: /(^|\/)(swagger(-ui)?(\.json|\.html)?|api-docs|openapi\.json|graphql|graphiql)(\/|$)/ },
  {
    rule: 'config-file',
    weight: 2,
    re: /(^|\/)(package(-lock)?\.json|composer\.(json|lock)|docker-compose\.ya?ml|dockerfile|web\.config|config\.(json|ya?ml|php|inc|js)|appsettings(\.\w+)?\.json|secrets?\.(json|ya?ml)|credentials(\.json)?|id_rsa(\.pub)?|id_dsa|[\w-]+\.(pem|key|pfx|p12))$/,
  },
  {
    rule: 'backup',
    weight: 2,
    re: /(\.(bak|swp|sql|sqlite3?|dump|old|orig)$|(^|\/)(backup|backups|dump|database|db|site|www|web|public_html|wwwroot)\.(zip|tar|tgz|gz|rar|7z)$)/,
  },
  { rule: 'logfile', weight: 2, re: /\.log$/ },
];

/** اگر مسیر مشکوک باشد قوی‌ترین قاعده را برمی‌گرداند، وگرنه null */
export function scannerRule(rawPath: string): ScannerHit | null {
  const decoded = normalizePath(rawPath);
  const clean = collapse(decoded);
  let best: ScannerHit | null = null;
  for (const r of RULES) {
    if (r.re.test(r.raw ? decoded : clean) && (!best || r.weight > best.weight)) {
      best = { rule: r.rule, weight: r.weight };
    }
  }
  return best;
}
