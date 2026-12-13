/**
 * Runtime-перемикачі провайдерів і CDN через .env:
 *
 *   DISABLED_PROVIDERS=uakino,uaserials
 *   DISABLED_CDNS=tortuga,hdvb
 *
 * Списки читаються на кожен виклик, тож значення з .env діє після рестарту
 * контейнера (важливо для вимкнення CDN, які садять трафік або ламаються).
 */

function parseList(raw: string | undefined): Set<string> {
  const list = (raw ?? '')
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return new Set(list);
}

export function isCdnDisabled(id?: string | null): boolean {
  if (!id) return false;
  const list = parseList(process.env.DISABLED_CDNS);
  return list.has(id.toLowerCase().trim());
}

export function isProviderDisabled(name?: string | null): boolean {
  if (!name) return false;
  const list = parseList(process.env.DISABLED_PROVIDERS);
  return list.has(name.toLowerCase().trim());
}

export function getDisabledCdns(): string[] {
  return Array.from(parseList(process.env.DISABLED_CDNS));
}

export function getDisabledProviders(): string[] {
  return Array.from(parseList(process.env.DISABLED_PROVIDERS));
}
