import type { VodExtractor, VodExtractionOptions, VodExtractionResult } from '../../../types/vod.js';
import { getHtml } from '../../../utils/http.js';
import { parseSniplyoPlayerHtml, resolveSniplyoUrlForIp } from './extract.js';
import { SNIPLYO_HOSTS, SNIPLYO_REFERER, SNIPLYO_REFERER_HOSTS } from './config.js';

/** Referer зі стороннього сайту вмикає анти-ліч sniplyo, тому лишаємо тільки «свої» хости. */
function resolveSniplyoReferer(referer?: string): string {
  if (!referer) return SNIPLYO_REFERER;

  try {
    const host = new URL(referer).hostname.toLowerCase();
    if (SNIPLYO_REFERER_HOSTS.some(allowed => host === allowed || host.endsWith(`.${allowed}`))) {
      return referer;
    }
  } catch {
    // некоректний Referer — беремо типовий
  }

  return SNIPLYO_REFERER;
}

export class SniplyoVodExtractor implements VodExtractor {
  readonly name = 'sniplyo';

  async extract(url: string, options: VodExtractionOptions = {}): Promise<VodExtractionResult | null> {
    if (!url) return null;

    let targetUrl = url;

    // Підтримка lazy routes вигляду /video.mp4?cdn=sniplyo&name=... або /master.m3u8?cdn=sniplyo&...
    if (targetUrl.includes('cdn=sniplyo')) {
      try {
        const parsed = new URL(targetUrl.startsWith('http') ? targetUrl : `http://localhost${targetUrl}`);
        const innerUrl = parsed.searchParams.get('url');
        if (innerUrl) {
          targetUrl = decodeURIComponent(innerUrl);
        } else {
          const name = parsed.searchParams.get('name');
          const pl = parsed.searchParams.get('pl');
          const id = parsed.searchParams.get('id');
          if (name) {
            targetUrl = `https://sniplyo.online/stream.php?name=${encodeURIComponent(name)}`;
          } else if (pl) {
            targetUrl = `https://sniplyo.online/stream.php?pl=${encodeURIComponent(pl)}`;
          } else if (id) {
            targetUrl = id.startsWith('http')
              ? id
              : `https://sniplyo.online/stream.php?${id.includes('pl=') || id.includes('name=') ? id : `name=${encodeURIComponent(id)}`}`;
          }
        }
      } catch {
        // ignore
      }
    }

    if (targetUrl.startsWith('//')) {
      targetUrl = `https:${targetUrl}`;
    }

    // Прямий MP4 приймаємо лише з хостів Sniplyo/Creavio, інакше чужий URL
    // із `.mp4` перехопив би цей екстрактор у загальному переборі.
    let isSniplyoHost = false;
    try {
      const host = new URL(targetUrl).hostname.toLowerCase();
      isSniplyoHost = SNIPLYO_HOSTS.some(h => host === h || host.endsWith(`.${h}`));
    } catch {
      isSniplyoHost = SNIPLYO_HOSTS.some(h => targetUrl.includes(h));
    }

    // Якщо це прямий MP4 потік
    if (isSniplyoHost && targetUrl.includes('.mp4') && !targetUrl.includes('stream.php')) {
      const finalUrl = options.clientIp
        ? await resolveSniplyoUrlForIp(targetUrl, options.clientIp)
        : targetUrl;
      return {
        sources: [{
          title: 'Moviestape',
          url: finalUrl,
          mime: 'video/mp4',
          lazy: {
            cdn: 'sniplyo',
            type: 'vod',
            url: finalUrl,
            directUrl: finalUrl,
          },
        }],
      };
    }

    try {
      const html = await getHtml(targetUrl, {
        signal: options.signal,
        headers: {
          'Referer': resolveSniplyoReferer(options.referer),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          ...(options.clientIp ? { 'X-Forwarded-For': options.clientIp } : {}),
          ...options.headers,
        },
      });

      return parseSniplyoPlayerHtml(html, targetUrl, options);
    } catch {
      return null;
    }
  }
}

export const sniplyoVod = new SniplyoVodExtractor();
export * from './config.js';
export {
  parseSniplyoPlayerHtml,
  parseSniplyoFolderTree,
  resolveSniplyoUrlForIp,
  normalizeSniplyoStreamUrl,
} from './extract.js';
