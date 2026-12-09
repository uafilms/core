import type {
  Provider,
  ProviderGetOptions,
  ProviderSearchOptions,
  ProviderResult,
  SearchResult,
} from '../../types/index.js';
import { searchUakinoWeb, getUakinoWeb } from './web.js';

/**
 * UAKino web provider. The local SQLite catalogue was intentionally removed:
 * its Ashdi ids rotate, so this provider only reads the live site and player
 * playlists. The site is Cloudflare-protected, hence the fallback priority.
 */
export class UakinoProvider implements Provider {
  readonly name = 'uakino';
  readonly cdns = ['ashdi', 'tortuga'] as const;
  readonly priority = 1 as const;

  async search(query: string, options?: ProviderSearchOptions): Promise<SearchResult[]> {
    try {
      return await searchUakinoWeb(query, options);
    } catch {
      return [];
    }
  }

  async get(
    target: SearchResult | string,
    options?: ProviderGetOptions
  ): Promise<ProviderResult | null> {
    try {
      return await getUakinoWeb(target, options);
    } catch {
      return null;
    }
  }
}

export const uakinoProvider = new UakinoProvider();
export const uakino = uakinoProvider;
export default uakinoProvider;
