/**
 * Розбір embed-сторінки Fenix: плейлист зі скрипта + вибір треку/субтитрів.
 */

import type { Subtitle } from '../../../types/media.js';
import type { VodExtractionOptions } from '../../../types/vod.js';
import { httpRequest } from '../../../utils/http.js';
import { buildLazyMasterUrl } from '../shared/lazy.js';
import {
  FENIX_ANIMEON_PLAYER_API,
  FENIX_ANIMEON_REFERER,
  FENIX_EMBED_ORIGIN,
  FENIX_FETCH_TIMEOUT,
  FENIX_HOST,
  FENIX_MEDIA_ACCESS_MARKER,
  FENIX_MEDIA_COOKIE,
  FENIX_MEDIA_HOST,
  FENIX_PLAYBACK_API,
  FENIX_PLAYLIST_MARKER,
  FENIX_UA,
} from './config.js';

export interface FenixTrack {
  label?: string;
  language?: string;
  track_type?: string;
  hls_url?: string;
  cast_avc_url?: string;
  thumbnail_url?: string;
  is_default?: boolean;
  voice_studio_id?: number | string;
}

export interface FenixSubtitle {
  label?: string;
  language?: string;
  kind?: string;
  url?: string;
  styled_url?: string;
  voice_studio_id?: number | string;
  voice_studio_name?: string;
}

export interface FenixEpisode {
  id?: string;
  number?: number;
  edition?: string;
  title?: string;
  hls_master_url?: string;
  cast_avc_url?: string;
  thumbnail_url?: string;
  tracks?: FenixTrack[];
  subtitles?: FenixSubtitle[];
}

/** Індекс плейлиста більше не містить доріжок — лише scoped токен для /api/playback. */
export interface FenixPlaybackInfo {
  version?: number;
  token?: string;
}

export interface FenixPlaylist {
  slug?: string;
  title_ua?: string;
  title_orig?: string;
  poster_url?: string;
  embed_url?: string;
  type?: string;
  default_edition?: string;
  episodes?: FenixEpisode[];
  mini_episodes?: FenixEpisode[];
  playback?: FenixPlaybackInfo;
}

export interface FenixEpisodeDetail {
  episode: FenixEpisode;
  token?: string;
}

export interface FenixMediaAccess {
  origin?: string;
  token?: string;
}

/**
 * Дістає JSON, присвоєний у інлайн-скрипті (`window.X = {...};`) — Fenix
 * віддає і плейлист, і media-токен саме так, одним рядком без обрамлення у JSON-тег.
 */
export function extractJsonAssignment(html: string, marker: string): unknown | null {
  const markerIndex = html.indexOf(marker);
  if (markerIndex < 0) return null;

  const start = html.indexOf('{', markerIndex);
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < html.length; i++) {
    const char = html[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }

  return null;
}

export function withToken(url: string, token: string): string {
  if (!token || /[?&]token=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}token=${token}`;
}

/**
 * Лінк на наш проксі для embed-сторінки: замість повного URL передаємо
 * `type=embed` + `id` (хвіст після /embed/), решта — як було.
 */
export function buildFenixLazyUrl(
  embedUrl: string,
  params: { episode?: number; voice?: string } = {},
): string {
  const embed = embedUrl.match(/\/embed\/(.+)$/i);
  if (embed) {
    return buildLazyMasterUrl('fenix', {
      type: 'embed',
      id: embed[1],
      ep: params.episode,
      voice: params.voice,
      mergeAudio: 1,
    });
  }

  return buildLazyMasterUrl('fenix', {
    url: embedUrl,
    ep: params.episode,
    voice: params.voice,
    mergeAudio: 1,
  });
}

export function normalizeVoice(value: string): string {
  return value
    .toLowerCase()
    .replace(/&amp;/g, '&')
    .replace(/[’'`ʼ]/g, '')
    .replace(/[^a-zа-яіїєґ0-9]+/gi, '');
}

/** Плеєр Fenix зветься 'Fenix', але id епізодів у animeon свої — розкриваємо їх в embed-URL. */
export async function resolveAnimeOnEpisodeEmbed(episodeId: string, options: VodExtractionOptions = {}): Promise<string | null> {
  try {
    const res = await httpRequest<{ videoUrl?: string }>(`${FENIX_ANIMEON_PLAYER_API}/${episodeId}/episode`, {
      headers: { Referer: FENIX_ANIMEON_REFERER, 'User-Agent': FENIX_UA },
      signal: options.signal,
      timeout: 8000,
    });
    const videoUrl = res.data?.videoUrl;
    return videoUrl?.includes(FENIX_HOST) ? videoUrl : null;
  } catch {
    return null;
  }
}

export function pickTrack(episode: FenixEpisode, voice?: string): FenixTrack | null {
  const tracks = (episode.tracks || []).filter((track) => track.track_type !== 'sub' && track.hls_url);
  if (tracks.length === 0) return null;
  // Без явної озвучки беремо доріжку, яку сайт позначив дефолтною.
  if (!voice) return tracks.find((track) => track.is_default) || tracks[0];

  const wanted = normalizeVoice(voice);
  const exact = tracks.find((track) => track.label && normalizeVoice(track.label) === wanted);
  if (exact) return exact;

  const partial = tracks.find((track) => {
    if (!track.label) return false;
    const label = normalizeVoice(track.label);
    return label.includes(wanted) || wanted.includes(label);
  });
  return partial || tracks[0];
}

/**
 * URL деталей серії. Індекс плейлиста тепер віддає лише номери серій, а
 * доріжки, субтитри та AVC-мастер приходять із цього ендпоінта.
 */
export function buildFenixEpisodeDetailUrl(playlist: FenixPlaylist, episode: FenixEpisode): string | null {
  if (!playlist.slug || typeof episode.number !== 'number') return null;
  const edition = episode.edition || playlist.default_edition || 'tv';
  return `${FENIX_PLAYBACK_API}/${encodeURIComponent(playlist.slug)}/episodes/${
    encodeURIComponent(edition)
  }/${encodeURIComponent(String(episode.number))}`;
}

/** Код плеєра з embed/vod-посилання — потрібен для повторного відкриття сесії. */
export function fenixPlaybackCode(target: string): string | null {
  const match = target.match(/\/(?:embed|vod)\/([^/?#]+)/i);
  return match ? match[1] : null;
}

async function requestFenixEpisodeDetail(
  playlist: FenixPlaylist,
  episode: FenixEpisode,
  playbackToken: string,
  mediaToken: string | undefined,
  options: VodExtractionOptions,
): Promise<FenixEpisodeDetail | null> {
  const url = buildFenixEpisodeDetailUrl(playlist, episode);
  if (!url) return null;

  const headers: Record<string, string> = {
    'User-Agent': FENIX_UA,
    'Accept': 'application/json',
    'Referer': `${FENIX_EMBED_ORIGIN}/`,
    'X-Fenix-Playback': playbackToken,
  };
  // Boot-сторінка ставить цю cookie; без неї частина сесій відповідає 403.
  if (mediaToken) headers.Cookie = `${FENIX_MEDIA_COOKIE}=${mediaToken}`;

  const res = await httpRequest<FenixEpisodeDetail>(url, {
    headers,
    signal: options.signal,
    timeout: FENIX_FETCH_TIMEOUT,
  });

  return res.data?.episode ? res.data : null;
}

async function reopenFenixPlaylist(code: string, options: VodExtractionOptions): Promise<FenixPlaylist | null> {
  try {
    const res = await httpRequest<FenixPlaylist>(`${FENIX_PLAYBACK_API}/open`, {
      method: 'POST',
      data: { code },
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': FENIX_UA,
        'Accept': 'application/json',
        'Referer': `${FENIX_EMBED_ORIGIN}/`,
      },
      signal: options.signal,
      timeout: FENIX_FETCH_TIMEOUT,
    });
    return res.data?.playback?.token ? res.data : null;
  } catch {
    return null;
  }
}

/**
 * Дістає доріжки серії. Якщо scoped токен протух (403), один раз перевідкриває
 * сесію через `/api/playback/open`, як це робить сам плеєр.
 */
export async function fetchFenixEpisodeDetail(
  playlist: FenixPlaylist,
  episode: FenixEpisode,
  options: VodExtractionOptions = {},
  mediaToken?: string,
  code?: string | null,
): Promise<FenixEpisodeDetail | null> {
  const playbackToken = playlist.playback?.token;
  if (!playbackToken) return null;

  try {
    const detail = await requestFenixEpisodeDetail(playlist, episode, playbackToken, mediaToken, options);
    if (detail) return detail;
    return null;
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status !== 403) return null;
  }

  const reopenCode = code || fenixPlaybackCode(playlist.embed_url || '');
  if (!reopenCode) return null;

  const reopened = await reopenFenixPlaylist(reopenCode, options);
  const freshToken = reopened?.playback?.token;
  if (!reopened || !freshToken) return null;

  try {
    return await requestFenixEpisodeDetail(reopened, episode, freshToken, mediaToken, options);
  } catch {
    return null;
  }
}

export async function fetchFenixText(url: string, options: VodExtractionOptions = {}): Promise<string | null> {
  try {
    const res = await httpRequest<string>(url, {
      headers: { 'User-Agent': FENIX_UA, Referer: FENIX_EMBED_ORIGIN + '/' },
      signal: options.signal,
      timeout: FENIX_FETCH_TIMEOUT,
      responseType: 'text',
    });
    return typeof res.data === 'string' ? res.data : String(res.data ?? '');
  } catch {
    return null;
  }
}

export function pickEpisode(playlist: FenixPlaylist, episodeNumber?: number): FenixEpisode | null {
  const episodes = playlist.episodes || [];
  if (episodes.length === 0) return null;
  // У плейлисті можуть бути TV- та mini-версії з однаковими номерами.
  // Дефолтне видання має пріоритет, інакше беремо перше.
  const preferred = episodes.filter(
    (episode) => !playlist.default_edition || episode.edition === playlist.default_edition,
  );
  const pool = preferred.length > 0 ? preferred : episodes;
  if (!episodeNumber) return pool[0];
  return pool.find((episode) => episode.number === episodeNumber) || pool[0];
}

/**
 * «Написи»/«Форсовані» (kind=signs|forced) — це оверлейні переклади написів на екрані.
 * Вони мають бути першими й увімкненими за замовчуванням: їх ставимо на позицію 0,
 * а parseMasterPlaylist віддає першому субтитру DEFAULT=YES,AUTOSELECT=YES, тож
 * video.js сам вмикає доріжку.
 */
const SIGNS_KINDS = new Set(['signs', 'forced']);
const SIGNS_LABEL_RE = /напис|forced|форсов/i;

export function isSignsSubtitle(sub: FenixSubtitle): boolean {
  const kind = (sub.kind || '').toLowerCase();
  if (SIGNS_KINDS.has(kind)) return true;
  return SIGNS_LABEL_RE.test(sub.label || '');
}

export function pickSubtitles(episode: FenixEpisode, track: FenixTrack | null, token: string): Subtitle[] {
  const subs = episode.subtitles || [];
  const voiceName = track?.label;
  const wantedVoice = voiceName ? normalizeVoice(voiceName) : null;
  const matchesVoice = (sub: FenixSubtitle): boolean =>
    !!wantedVoice && !!sub.voice_studio_name && normalizeVoice(sub.voice_studio_name) === wantedVoice;

  const signsVoice: FenixSubtitle[] = [];
  const signsOther: FenixSubtitle[] = [];
  const fullVoice: FenixSubtitle[] = [];
  const fullOther: FenixSubtitle[] = [];

  for (const sub of subs) {
    if (!sub.url) continue;
    const bucket = isSignsSubtitle(sub)
      ? matchesVoice(sub)
        ? signsVoice
        : signsOther
      : matchesVoice(sub)
        ? fullVoice
        : fullOther;
    bucket.push(sub);
  }

  const ordered = [...signsVoice, ...signsOther, ...fullVoice, ...fullOther];

  const seen = new Set<string>();
  const subtitles: Subtitle[] = [];
  for (const sub of ordered) {
    // Стилізована версія (ASS) йде першою: плеєр рендерить її через libass,
    // а VTT лишається як запасний варіант, якщо стилізовані не заведуться.
    if (sub.styled_url) {
      const styledUrl = withToken(sub.styled_url, token);
      if (!seen.has(styledUrl)) {
        seen.add(styledUrl);
        subtitles.push({
          lang: sub.language || 'uk',
          label: sub.label || 'Субтитри',
          url: styledUrl,
          format: 'ass',
        });
      }
    }

    const url = withToken(sub.url as string, token);
    if (seen.has(url)) continue;
    seen.add(url);
    subtitles.push({
      lang: sub.language || 'uk',
      label: sub.label || 'Субтитри',
      url,
      format: 'vtt',
    });
  }
  return subtitles;
}

export interface FenixInput {
  target: string;
  voice?: string;
  episodeNumber?: number;
}

export interface FenixContext {
  playlist: FenixPlaylist;
  episode: FenixEpisode;
  token: string;
  voice?: string;
  target: string;
}

export function parseFenixUrl(url: string): FenixInput | null {
  if (!url) return null;
  let target = url;
  let voice: string | undefined;
  let episodeNumber: number | undefined;

  try {
    const parsed = new URL(url.startsWith('http') ? url : `http://localhost${url}`);
    const rawVoice = parsed.searchParams.get('voice') || parsed.searchParams.get('translation');
    if (rawVoice) voice = rawVoice;

    const rawEpisode = parsed.searchParams.get('ep') || parsed.searchParams.get('episode');
    if (rawEpisode) episodeNumber = parseInt(rawEpisode, 10) || undefined;

    const type = parsed.searchParams.get('type')?.toLowerCase();
    const animeOnId = parsed.searchParams.get('id') || parsed.searchParams.get('episodeId');
    const innerUrl = parsed.searchParams.get('url');

    if (innerUrl) target = decodeURIComponent(innerUrl);
    else if (type === 'animeon' && animeOnId) return { target: `animeon:${animeOnId}`, voice, episodeNumber };
    else if (type === 'embed' && animeOnId) target = `${FENIX_EMBED_ORIGIN}/embed/${animeOnId}`;

    // Епізод може бути закодований лише в embed-URL від animeon API (?ep=N)
    if (episodeNumber === undefined) {
      try {
        const targetUrl = new URL(target);
        const rawTargetEp = targetUrl.searchParams.get('ep') || targetUrl.searchParams.get('episode');
        if (rawTargetEp) episodeNumber = parseInt(rawTargetEp, 10) || undefined;
      } catch {
        // ignore
      }
    }
  } catch {
    return null;
  }

  return { target, voice, episodeNumber };
}

export async function resolveFenixContext(input: FenixInput, options: VodExtractionOptions = {}): Promise<FenixContext | null> {
  let target = input.target;
  if (target.startsWith('animeon:')) {
    const embed = await resolveAnimeOnEpisodeEmbed(target.slice('animeon:'.length), options);
    if (!embed) return null;
    target = embed;
  }

  if (!target.includes(FENIX_HOST) || target.includes(FENIX_MEDIA_HOST)) return null;

  let episodeNumber = input.episodeNumber;
  if (episodeNumber === undefined) {
    try {
      const targetUrl = new URL(target);
      const rawTargetEp = targetUrl.searchParams.get('ep') || targetUrl.searchParams.get('episode');
      if (rawTargetEp) episodeNumber = parseInt(rawTargetEp, 10) || undefined;
    } catch {
      // ignore
    }
  }

  const html = await fetchFenixText(target, options);
  if (!html) return null;

  let playlist = extractJsonAssignment(html, FENIX_PLAYLIST_MARKER) as FenixPlaylist | null;
  const access = extractJsonAssignment(html, FENIX_MEDIA_ACCESS_MARKER) as FenixMediaAccess | null;
  const token = access?.token;
  if (!playlist || !token) return null;

  let episode = pickEpisode(playlist, episodeNumber);
  if (!episode) return null;

  // Новий індекс віддає лише номери серій: доріжки й субтитри дотягуємо окремо.
  if (!episode.tracks?.length) {
    // Статична сторінка плеєра не містить scoped токена — відкриваємо сесію сами.
    if (!playlist.playback?.token) {
      const code = fenixPlaybackCode(target);
      const reopened = code ? await reopenFenixPlaylist(code, options) : null;
      if (reopened) {
        playlist = reopened;
        episode = pickEpisode(playlist, episodeNumber) || episode;
      }
    }

    const detail = await fetchFenixEpisodeDetail(
      playlist,
      episode,
      options,
      token,
      fenixPlaybackCode(target),
    );
    if (detail) episode = detail.episode;
  }

  return { playlist, episode, token, voice: input.voice, target };
}
