import type { ProviderResult, SearchResult } from '../../types/media.js';
import type { ProviderGetOptions } from '../../types/provider.js';
import { getKinoUkrDb } from './db-ops.js';
import { getKinoUkrWeb } from './web.js';

export async function getKinoUkr(
  target: SearchResult | string,
  options: ProviderGetOptions = {}
): Promise<ProviderResult | null> {
  // 1. If explicit web target (from web search or direct URL)
  if (typeof target === 'object' && target.details?.source === 'web') {
    return getKinoUkrWeb(target, options);
  }

  if (typeof target === 'string' && (target.startsWith('http') || target.includes('.html'))) {
    return getKinoUkrWeb(target, options);
  }

  // 2. Prefer the live title page: ashdi/tortuga ids у каталозі lampac застарівають,
  //    а сторінка kinoukr.tv завжди містить актуальні плеєри.
  const pageUrl =
    typeof target === 'object'
      ? target.url || (target.id?.startsWith('http') ? target.id : '')
      : '';
  if (pageUrl) {
    try {
      const webResult = await getKinoUkrWeb(pageUrl, options);
      if (webResult) {
        return webResult;
      }
    } catch (err) {
      // Сторінка недоступна — пробуємо локальну базу
    }
  }

  // 3. Try DB fallback
  try {
    const dbResult = await getKinoUkrDb(target, options);
    if (dbResult) {
      return dbResult;
    }
  } catch (err) {
    // Continue to web fallback
  }

  // 4. Fallback to web
  try {
    const query = typeof target === 'string' && target.startsWith('tt') && options.meta?.title
      ? options.meta.title
      : target;
    return await getKinoUkrWeb(query, options);
  } catch (err) {
    return null;
  }
}
