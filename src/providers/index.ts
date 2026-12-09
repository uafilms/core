export { UakinoProvider, uakinoProvider, uakino } from './uakino/main.js';
export { KinoUkrProvider, kinoukrProvider, kinoukr } from './kinoukr/main.js';
export { UaSerialsProvider, uaserialsProvider } from './uaserials/main.js';
export { UaSerialsMyProvider, uaserialsMyProvider } from './uaserials-my/main.js';
export { EneyidaProvider, eneyidaProvider } from './eneyida/main.js';
export {
  MakhnoProvider,
  makhnoProvider,
  WormholeProvider,
  wormholeProvider,
} from './makhno/main.js';
export { BambooUaProvider, bambooUaProvider } from './bambooua/main.js';
export { AnimeOnProvider, animeOnProvider } from './animeon/main.js';
export { AniHubProvider, anihubProvider, anihub } from './anihub/main.js';
export { FrankoProvider, frankoProvider } from './franko/main.js';
export { AniWorldProvider, aniWorldProvider } from './aniworld/main.js';
export { UaflixProvider, uaflixProvider } from './uaflix/main.js';
export { MikaiProvider, mikaiProvider } from './mikai/main.js';
export { UaKinoAXProvider, uakinoAxProvider, uakinoAx } from './uakino-ax/main.js';
export { SerialnoProvider, serialnoProvider } from './serialno/main.js';
export { KinostrainProvider, kinostrainProvider } from './kinostrain/main.js';
export { UfdubProvider, ufdubProvider } from './ufdub/main.js';
export { KlonProvider, klonProvider } from './klon/main.js';
export { UnimayProvider, unimayProvider } from './unimay/main.js';
export { UaSerialsFmProvider, uaserialsFmProvider } from './uaserials-fm/main.js';
export { MoviestapeProvider, moviestapeProvider } from './moviestape/main.js';

import { uakinoProvider } from './uakino/main.js';
import { kinoukrProvider } from './kinoukr/main.js';
import { uaserialsProvider } from './uaserials/main.js';
import { uaserialsMyProvider } from './uaserials-my/main.js';
import { eneyidaProvider } from './eneyida/main.js';
import { makhnoProvider } from './makhno/main.js';
import { bambooUaProvider } from './bambooua/main.js';
import { animeOnProvider } from './animeon/main.js';
import { anihubProvider } from './anihub/main.js';
import { aniWorldProvider } from './aniworld/main.js';
import { uaflixProvider } from './uaflix/main.js';
import { mikaiProvider } from './mikai/main.js';
import { serialnoProvider } from './serialno/main.js';
import { kinostrainProvider } from './kinostrain/main.js';
import { ufdubProvider } from './ufdub/main.js';
import { klonProvider } from './klon/main.js';
import { unimayProvider } from './unimay/main.js';
import { uaserialsFmProvider } from './uaserials-fm/main.js';
import { moviestapeProvider } from './moviestape/main.js';
import type { Provider } from '../types/provider.js';

export const providers: Provider[] = [
  kinoukrProvider,
  uakinoProvider,
  makhnoProvider,
  uaserialsProvider,
  uaserialsMyProvider,
  eneyidaProvider,
  bambooUaProvider,
  // AniHub (anihub.in.ua) стоїть попереду AnimeOn: він власник Fenix CDN,
  // тому його fenix-джерело (одне відео + audioTracks) виграє за бар'єром claimedCdns.
  anihubProvider,
  animeOnProvider,
  // Franko disabled: franko.uacdn.online gated POST /api/player/files behind Cloudflare
  // Turnstile and answers 403 "captcha failed" without a token. The provider is still
  // exported above; re-add `frankoProvider` here to re-enable it.
  aniWorldProvider,
  uaflixProvider,
  mikaiProvider,
  // UaKinoAX disabled: origin uakino.ax returns Cloudflare 522. Re-add
  // uakinoAxProvider here when the origin is back.
  serialnoProvider,
  kinostrainProvider,
  ufdubProvider,
  klonProvider,
  unimayProvider,
  uaserialsFmProvider,
  moviestapeProvider,
];
