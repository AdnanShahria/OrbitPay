export const ORBIT_MARKETING_URL = 'https://orbitsaas.cloud';
export const ORBIT_MARKETING_DOMAIN = 'orbitsaas.cloud';
export const ORBIT_MARKETING_BRAND = 'OrbitSaaS.cloud';
export const ORBIT_MARKETING_TAGLINE = 'From Ideas to Digital Reality.';

/**
 * Escapes HTML special characters for safe interpolation into email templates.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeMarketingUrl(url?: string): string {
  const trimmed = (url || '').trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  return ORBIT_MARKETING_URL;
}

/**
 * Renders the single-line OrbitSaaS.cloud marketing footer for Orbit Pay HTML emails.
 */
export function renderOrbitEmailBrandingHtml(
  variant: 'table-row' | 'block' = 'block',
  marketingUrl?: string
): string {
  const safeHref = escapeHtml(normalizeMarketingUrl(marketingUrl));
  const inner = `
    <div style="font-size:11px;line-height:16px;color:#71717A;">
      <a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#09090B;font-weight:600;text-decoration:none;">${escapeHtml(ORBIT_MARKETING_BRAND)}</a>
      &mdash;
      <span style="color:#09090B;font-weight:500;">${escapeHtml(ORBIT_MARKETING_TAGLINE)}</span>
      &middot;
      <a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#09090B;font-weight:600;text-decoration:underline;">Visit ${escapeHtml(ORBIT_MARKETING_DOMAIN)} &rarr;</a>
    </div>
  `.trim();

  if (variant === 'table-row') {
    return `
          <tr>
            <td style="padding:12px 28px 16px;background-color:#FFFFFF;border-top:1px solid #E4E4E7;text-align:center;">
              ${inner}
            </td>
          </tr>`;
  }

  return `
      <div style="margin-top:16px;padding-top:12px;border-top:1px solid #E4E4E7;text-align:center;">
        ${inner}
      </div>`;
}

/**
 * Appends the single-line OrbitSaaS.cloud marketing footer to plain-text emails.
 */
export function appendOrbitEmailBrandingText(text: string, marketingUrl?: string): string {
  const safeUrl = normalizeMarketingUrl(marketingUrl);
  return [
    text.trimEnd(),
    '',
    '---',
    `${ORBIT_MARKETING_BRAND} — ${ORBIT_MARKETING_TAGLINE} · ${safeUrl}`,
  ].join('\n');
}
