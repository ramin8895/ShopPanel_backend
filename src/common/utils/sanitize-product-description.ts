/**
 * Conservative server-side allow-list sanitizer for product rich descriptions.
 *
 * The storefront renders this field as HTML, so never persist arbitrary markup.
 * Only editor-generated formatting, links and images are retained.
 */
const ALLOWED_TAGS = new Set([
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'strike',
  'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'blockquote', 'a', 'img', 'hr', 'span', 'div', 'font',
]);
const VOID_TAGS = new Set(['br', 'img', 'hr']);
const DROP_CONTENT_TAGS = /<(script|style|iframe|object|embed|svg|math|template|noscript)\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>/gi;

function safeUrl(value: string, image = false): string | null {
  const compact = value.replace(/[\\u0000-\\u0020\\u007f]+/g, '').trim();
  if (!compact) return null;
  if (/^(https?:\\/\\/|mailto:|#)/i.test(compact)) return compact;
  if (/^\\/(?!\\/)/.test(compact)) return compact;
  if (image && /^\\.\\.?\\//.test(compact)) return compact;
  return null;
}

function safeStyle(value: string): string {
  const declarations: string[] = [];
  for (const part of value.split(';')) {
    const colon = part.indexOf(':');
    if (colon < 1) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const raw = part.slice(colon + 1).trim();
    const normalized = raw.toLowerCase();
    if (!raw || /[<>\\u0000-\\u001f]/.test(raw) || /url\\s*\\(|expression|javascript|@import|\\\\/i.test(raw)) continue;

    if (property === 'text-align' && /^(left|right|center|justify)$/.test(normalized)) {
      declarations.push(`text-align:${normalized}`);
    } else if (
      (property === 'color' || property === 'background-color') &&
      /^(#[0-9a-f]{3,8}|rgba?\\([0-9.,%\\s]+\\)|hsla?\\([0-9.,%\\s]+\\)|[a-z]{3,20})$/i.test(raw)
    ) {
      declarations.push(`${property}:${raw}`);
    } else if (
      property === 'font-size' &&
      /^(?:[1-9]|[1-3][0-9]|4[0-8])(?:px|pt)$|^(?:0?\\.[5-9]|1(?:\\.[0-9]+)?|2)(?:rem|em)$|^(?:[1-9][0-9]?|100)%$/i.test(normalized)
    ) {
      declarations.push(`font-size:${normalized}`);
    } else if (
      property === 'font-weight' &&
      /^(normal|bold|[1-9]00)$/.test(normalized)
    ) {
      declarations.push(`font-weight:${normalized}`);
    } else if (
      property === 'font-style' &&
      /^(normal|italic|oblique)$/.test(normalized)
    ) {
      declarations.push(`font-style:${normalized}`);
    } else if (
      property === 'text-decoration' &&
      /^(none|underline|line-through)$/.test(normalized)
    ) {
      declarations.push(`text-decoration:${normalized}`);
    }
  }
  return declarations.join(';');
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&(?!(?:#\\d+|#x[\\da-f]+|[a-z][\\da-z]+);)/gi, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function attributesFor(tag: string, source: string): string {
  const attrs: string[] = [];
  const pattern = /([^\\s=/>]+)(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction') continue;

    if (name === 'style') {
      const style = safeStyle(value);
      if (style) attrs.push(`style="${escapeAttribute(style)}"`);
      continue;
    }
    if (tag === 'a' && (name === 'href' || name === 'title')) {
      if (name === 'href') {
        const url = safeUrl(value);
        if (url) attrs.push(`href="${escapeAttribute(url)}"`);
      } else attrs.push(`title="${escapeAttribute(value)}"`);
      continue;
    }
    if (tag === 'img' && ['src', 'alt', 'title', 'width', 'height'].includes(name)) {
      if (name === 'src') {
        const url = safeUrl(value, true);
        if (url) attrs.push(`src="${escapeAttribute(url)}"`);
      } else if (name === 'width' || name === 'height') {
        const number = Number(value);
        if (Number.isInteger(number) && number > 0 && number <= 2000) attrs.push(`${name}="${number}"`);
      } else attrs.push(`${name}="${escapeAttribute(value)}"`);
      continue;
    }
    if (tag === 'font' && (name === 'color' || name === 'size')) {
      if (name === 'color' && /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(value)) {
        attrs.push(`color="${escapeAttribute(value)}"`);
      } else if (name === 'size' && /^[1-7]$/.test(value)) {
        attrs.push(`size="${value}"`);
      }
    }
  }
  if (tag === 'a' && attrs.some((a) => a.startsWith('href='))) {
    attrs.push('rel="noopener noreferrer nofollow"');
  }
  return attrs.length ? ` ${attrs.join(' ')}` : '';
}

/** Sanitizes editor HTML; plain text and legacy descriptions remain supported. */
export function sanitizeProductDescription(value: string): string {
  if (!value) return '';
  const withoutDangerousContent = value
    .replace(/<!--[\\s\\S]*?-->/g, '')
    .replace(DROP_CONTENT_TAGS, '');

  return withoutDangerousContent.replace(
    /<\\/?([a-z][a-z0-9-]*)\\b([^>]*)>/gi,
    (match, rawTag: string, rawAttributes: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_TAGS.has(tag)) return '';
      const closing = /^<\\//.test(match);
      if (closing) return VOID_TAGS.has(tag) ? '' : `</${tag}>`;
      return `<${tag}${attributesFor(tag, rawAttributes.replace(/\\/$/, ''))}${VOID_TAGS.has(tag) ? ' />' : '>'}`;
    },
  );
}
