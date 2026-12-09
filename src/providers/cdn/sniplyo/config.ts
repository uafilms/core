export const SNIPLYO_ORIGIN = 'https://sniplyo.online';
export const SNIPLYO_REFERER = 'https://moviestape.lat/';
export const SNIPLYO_HOSTS = ['sniplyo.online', 'creavio.online'];

/**
 * Хости, з яких sniplyo.online очікує Referer. З будь-яким іншим Referer
 * `stream.php` віддає анти-ліч сторінку без `file:`/`pl:`.
 */
export const SNIPLYO_REFERER_HOSTS = ['moviestape.lat', 'sniplyo.online', 'creavio.online'];

export const SNIPLYO_IFRAME_RE = /https?:\/\/(?:sniplyo|creavio)\.online\/stream\.php\?(?:name|pl)=[^"'\s]+/i;
export const SNIPLYO_FILE_RE = /file\s*:\s*["']([^"']+)["']/i;
export const SNIPLYO_PL_RE = /pl\s*:\s*["']([^"']+)["']/i;
