import { SocksProxyAgent } from 'socks-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { AsyncLocalStorage } from 'node:async_hooks';
import { log, logWarn } from './logger.js';

const providerContext = new AsyncLocalStorage<string>();
const sessionContext = new AsyncLocalStorage<string>();

/**
 * Runs a function within the context of a given provider/vod name
 */
export function runWithProvider<T>(providerName: string, fn: () => T): T {
  return providerContext.run(providerName.toLowerCase().trim(), fn);
}

/**
 * Returns the currently active provider name if executing within runWithProvider
 */
export function getActiveProvider(): string | undefined {
  return providerContext.getStore();
}

/**
 * Runs a function with a proxy session id. Pools whose URL contains `{sid}`
 * (sticky rotation endpoints, e.g. Webshare `user-CA-CZ-FI-{sid}`) use it to
 * keep one exit IP for the whole playback chain.
 */
export function runWithSession<T>(session: string | undefined, fn: () => T): T {
  if (!session) return fn();
  return sessionContext.run(session, fn);
}

export function getActiveSession(): string | undefined {
  return sessionContext.getStore();
}

export interface ProxyConfigResult {
  httpAgent?: any;
  httpsAgent?: any;
  proxy?: false;
}

interface ProxyEntry {
  /** Original pool URL; may contain a `{sid}` placeholder. */
  url: string;
  /** Prebuilt agent for pools without a session placeholder. */
  agent?: any;
}

export class ProxyManager {
  private agents: ProxyEntry[] = [];
  private targetAgents = new Map<string, ProxyEntry[]>();
  private fallbackAgents: ProxyEntry[] = [];
  private fallbackTargetAgents = new Map<string, ProxyEntry[]>();
  private proxyAll = false;
  private enabledSet = new Set<string>();
  private counter = 0;
  private sessionAgents = new Map<string, any>();

  constructor() {
    this.reload();
  }

  private createAgent(rawUrl: string): any | null {
    let url = rawUrl;
    if (url.includes('gw.dataimpulse.com') && !url.includes('__sessid')) {
      url = url.replace(/(__cr\.[a-z]{2})/i, (m) => `${m}__sessid.uafilms`);
    }
    try {
      if (url.startsWith('socks')) {
        return new SocksProxyAgent(url);
      }
      return new HttpsProxyAgent(url);
    } catch (e: any) {
      logWarn('proxy', `Invalid proxy URL: ${rawUrl} (${e.message})`);
      return null;
    }
  }

  /**
   * Resolves a pool entry into a usable agent. Entries with `{sid}` build one
   * agent per session id and reuse it, so every request of a session hits the
   * same exit IP.
   */
  private resolveAgent(entry: ProxyEntry, session?: string): any | null {
    if (entry.agent) return entry.agent;
    if (!/\{sid\}/i.test(entry.url)) {
      const agent = this.createAgent(entry.url);
      if (agent) entry.agent = agent;
      return agent;
    }

    const resolved = entry.url.replace(/\{sid\}/gi, encodeURIComponent(session || 'rotate'));
    const cached = this.sessionAgents.get(resolved);
    if (cached) return cached;

    const agent = this.createAgent(resolved);
    if (agent) this.sessionAgents.set(resolved, agent);
    return agent;
  }

  private parsePool(rawValue: string | undefined): {
    global: ProxyEntry[];
    targets: Map<string, ProxyEntry[]>;
  } {
    const global: ProxyEntry[] = [];
    const targets = new Map<string, ProxyEntry[]>();
    const entries = rawValue
      ? rawValue.split(',').map((s) => s.trim()).filter(Boolean)
      : [];

    for (const rawEntry of entries) {
      // Optional per-provider prefix: "ashdi:socks5://user:pass@host:port".
      // Plain URLs keep the old global-pool behaviour.
      const match = rawEntry.match(/^([a-z0-9][a-z0-9_-]*):((?:socks5h?|socks4a?|https?):\/\/.+)$/i);
      const target = match ? match[1].toLowerCase() : '';
      const rawUrl = match ? match[2] : rawEntry;
      const entry: ProxyEntry = { url: rawUrl };

      if (!/\{sid\}/i.test(rawUrl)) {
        const agent = this.createAgent(rawUrl);
        if (!agent) continue;
        entry.agent = agent;
      }

      if (target) {
        const list = targets.get(target) ?? [];
        list.push(entry);
        targets.set(target, list);
      } else {
        global.push(entry);
      }
    }

    return { global, targets };
  }

  public reload() {
    const primary = this.parsePool(process.env.PROXIES);
    this.agents = primary.global;
    this.targetAgents = primary.targets;

    const fallback = this.parsePool(process.env.PROXIES_FALLBACK);
    this.fallbackAgents = fallback.global;
    this.fallbackTargetAgents = fallback.targets;

    const rawList = (process.env.PROXIED_PROVIDERS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    this.proxyAll = rawList.includes('*');
    this.enabledSet = new Set(rawList);
    this.counter = 0;
    this.sessionAgents.clear();

    const targetSummary = Array.from(this.targetAgents.entries())
      .map(([name, list]) => `${name}=${list.length}`)
      .join(', ');
    const fallbackTargetSummary = Array.from(this.fallbackTargetAgents.entries())
      .map(([name, list]) => `${name}=${list.length}`)
      .join(', ');

    if (
      this.agents.length > 0 ||
      this.targetAgents.size > 0 ||
      this.fallbackAgents.length > 0 ||
      this.fallbackTargetAgents.size > 0
    ) {
      log(
        'proxy',
        `Initialized ${this.agents.length} global agents` +
          (targetSummary ? `; per-target: ${targetSummary}` : '') +
          (this.fallbackAgents.length > 0
            ? `; fallback global: ${this.fallbackAgents.length}`
            : '') +
          (fallbackTargetSummary ? `; fallback per-target: ${fallbackTargetSummary}` : '') +
          `. Proxied targets: ${this.proxyAll ? '*' : Array.from(this.enabledSet).join(', ') || 'none'}`
      );
    }
  }

  public isProxied(target?: string, url?: string): boolean {
    const active = (target || getActiveProvider() || '').toLowerCase().trim();
    if (
      active &&
      ((this.targetAgents.get(active)?.length ?? 0) > 0 ||
        (this.fallbackTargetAgents.get(active)?.length ?? 0) > 0)
    ) {
      return true;
    }
    if (this.agents.length === 0 && this.fallbackAgents.length === 0) return false;
    if (this.proxyAll) return true;

    const lowerTarget = (target || '').toLowerCase().trim();
    if (lowerTarget && this.enabledSet.has(lowerTarget)) {
      return true;
    }

    if (url) {
      const lowerUrl = url.toLowerCase();
      for (const item of this.enabledSet) {
        if (lowerUrl.includes(item)) {
          return true;
        }
      }
    }

    return false;
  }

  public getConfig(target?: string, url?: string, attempt = 0, session?: string): ProxyConfigResult {
    const active = (target || getActiveProvider() || '').toLowerCase().trim();
    const useFallback = attempt > 0;
    const sessionId = session || getActiveSession();

    const primaryTarget = active ? this.targetAgents.get(active) : undefined;
    const fallbackTarget = active ? this.fallbackTargetAgents.get(active) : undefined;

    let targetPool = useFallback
      ? fallbackTarget && fallbackTarget.length > 0
        ? fallbackTarget
        : primaryTarget
      : primaryTarget;
    let globalPool = useFallback
      ? this.fallbackAgents.length > 0
        ? this.fallbackAgents
        : this.agents
      : this.agents;

    // If only a fallback pool is configured, use it from the first attempt.
    if (!useFallback && !(targetPool && targetPool.length) && globalPool.length === 0) {
      targetPool = fallbackTarget;
      globalPool = this.fallbackAgents;
    }

    const pool = targetPool && targetPool.length > 0 ? targetPool : globalPool;
    if (pool.length === 0) {
      return {};
    }
    // A per-target pool always applies; the global pool still obeys
    // PROXIED_PROVIDERS so unrelated providers stay direct.
    if (!(targetPool && targetPool.length > 0) && !this.isProxied(active, url)) {
      return {};
    }

    // З сесією пул вибирається детерміновано: усі запити одного стріму йдуть
    // через один entry (sticky-сесія або статичний проксі). Без сесії —
    // звичайний round-robin, як раніше.
    let index: number;
    if (sessionId) {
      let hash = 2166136261;
      for (let i = 0; i < sessionId.length; i++) {
        hash ^= sessionId.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
      }
      index = (hash >>> 0) % pool.length;
    } else {
      index = this.counter % pool.length;
      this.counter++;
    }

    const entry = pool[index];
    const agent = this.resolveAgent(entry, sessionId);
    if (!agent) return {};
    return {
      httpAgent: agent,
      httpsAgent: agent,
      proxy: false,
    };
  }
}

export const proxyManager = new ProxyManager();
