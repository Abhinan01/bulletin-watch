// Accept a single mailbox that the mail relay can address. Preserve plus tags.
export function normalizeEmail(value: unknown): string | undefined {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) return;
  const email = value.trim().toLowerCase();
  const [local, domain, ...extra] = email.split('@');
  if (!domain || extra.length || email.length > 254 || local.length > 64) return;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || local.startsWith('.') ||
      local.endsWith('.') || local.includes('..')) return;
  const labels = domain.split('.');
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return;
  if (!/^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!)) return;
  return email;
}
