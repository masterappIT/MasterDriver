import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '../../generated/prisma';
import { extractClientMeta, formatAppVersion, parseUserAgentDevice } from '../common/device-info';
import { PrismaService } from '../prisma.service';
import { MEDIA_STORAGE, type MediaStorage } from '../storage/media-storage';
import { createReportLimiter, normalizeReportedPage, type LoadReport } from './load-report';
import { createPlaceResolver, lookUpLocalPlace, type Area, type Place } from './region';
import { categoryOf, clientOf, hongKongDay, isPassiveScene, observed, queryOperation, sceneOf, sourceOf, telemetry, type Client, type TelemetrySource } from './telemetry';

/** How often each instance adds its counts to the database and writes its live state. */
export const FLUSH_MS = 15_000;
/** 在線: a signed-in driver or a passenger page that made a request in the last 5 minutes. */
export const PRESENCE_WINDOW_MS = 5 * 60_000;
/** Instances that have not written for this long have stopped. */
const INSTANCE_FRESH_MS = 45_000;
const SLOW_MS = 800;
/** End-to-end client page load threshold (boot shell or first screen data). */
export const SLOW_LOAD_MS = 1_500;
const KEEP_DAYS = 30;
const CLEANUP_MS = 60 * 60_000;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_RATE_LIMITED_ENTRIES = 500;

interface RateLimitedEntry {
  ip: string;
  path: string;
  count: number;
  lastAt: number;
}

/** 通知 streams one API instance can hold before other requests wait (Cloud Run's 80 per instance). */
const STREAMS_PER_INSTANCE = 80;
/** Hard cap on in-memory active presence entries so UA-spoofing scans cannot bloat memory or Postgres JSONB. */
export const MAX_ACTIVITY_ENTRIES = 2_000;

interface Counter {
  day: Date;
  region: string;
  area: Area;
  source: TelemetrySource;
  client: Client;
  category: 'application' | 'health';
  count: number;
  errors: number;
  clientErrors: number;
  slow: number;
  totalMs: number;
}

interface LoadCounter {
  day: Date;
  area: Area;
  region: string;
  client: Client;
  page: string;
  readyCount: number;
  cachedCount: number;
  slowCount: number;
  stalledCount: number;
  failedCount: number;
  offlineCount: number;
  totalBootMs: number;
  dataCount: number;
  totalDataMs: number;
}

interface DeviceSnapshot {
  client: Client;
  appVersion: string | null;
  appBuild: number | null;
  deviceLabel: string | null;
  versionLabel: string | null;
}

/** Someone active in the last 5 minutes: a signed-in driver by id, a passenger page by an unstored hash. */
interface Activity {
  kind: 'driver' | 'passenger';
  userId?: string;
  client: Client;
  appVersion?: string | null;
  appBuild?: number | null;
  deviceLabel?: string | null;
  versionLabel?: string | null;
  scene?: string | null;
  region: string;
  lastActivityAt: number;
}

/** An open 通知 stream: a driver with the app open. */
interface Connection {
  userId: string;
  client: Client;
  appVersion?: string | null;
  appBuild?: number | null;
  deviceLabel?: string | null;
  versionLabel?: string | null;
  region: string;
  connectedAt: number;
}

interface PresenceState {
  activity: Activity[];
  connections: Connection[];
}

type AuthedRequest = Request & { user?: { id: string } };

/**
 * 數據流監控 on this API instance: every finished request is counted by day, region, part of
 * MasterDriver and browser, and told to watching admin pages; who is active is kept for five
 * minutes. Counts and live state go to the database every 15 seconds so the page adds up every
 * instance. Nothing here may slow down or fail a request.
 */
@Injectable()
export class ObservabilityService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ObservabilityService.name);
  readonly instanceId = randomUUID();
  private readonly startedAt = new Date();
  private counters = new Map<string, Counter>();
  private loadCounters = new Map<string, LoadCounter>();
  private readonly activity = new Map<string, Activity>();
  private readonly connections = new Map<symbol, Connection>();
  private readonly rateLimited = new Map<string, RateLimitedEntry>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastCleanup = 0;
  private readonly failureLogged = new Map<string, number>();
  /** The last write of counts to the database, as the page shows it. */
  write: { status: 'pending' | 'ok' | 'error'; at: string | null } = { status: 'pending', at: null };

  private readonly resolvePlace = createPlaceResolver(lookUpLocalPlace, (error) =>
    this.warnOnce(error instanceof Error && error.message.includes('ENOENT') ? 'GeoIP database missing' : 'GeoIP lookup failed'),
  );

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.flush(), FLUSH_MS);
    this.timer.unref?.();
    PrismaService.onQuery = (sql, durationMs) => {
      if (!telemetry.watched) return;
      const operation = queryOperation(sql);
      if (operation) telemetry.emit({ type: 'data:end', source: 'data', operation, status: 'success', durationMs });
    };
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    PrismaService.onQuery = undefined;
    await this.flush();
    await this.prisma.observabilityInstance.deleteMany({ where: { id: this.instanceId } }).catch(() => undefined);
  }

  // ------------------------------------------------------------- phones' load reports

  private readonly allowReport = createReportLimiter();
  private readonly loadLogger = new Logger('LoadReport');

  /**
   * How opening a page went on a phone: aggregated into `ObservabilityLoadStat` every 15s
   * and logged with area/client (never IP, user ID, or link code).
   */
  async reportClientLoad(request: Request, report: LoadReport, now = new Date()) {
    if (!this.allowReport(request.ip ?? '')) return;
    const place = await this.resolvePlace(request.ip);
    const client = clientOf(request.headers['user-agent'], request.headers['x-md-client']);
    const page = normalizeReportedPage(report.page);
    this.countLoad({ day: hongKongDay(now), area: place.area, region: place.region, client, page }, report);
    this.loadLogger.log(
      JSON.stringify({ event: 'client-load', ...report, page, region: place.region, area: place.area, client }),
    );
  }

  private countLoad(key: { day: Date; area: Area; region: string; client: Client; page: string }, report: LoadReport) {
    const id = [key.day.toISOString(), key.area, key.region, key.client, key.page].join('|');
    const counter = this.loadCounters.get(id) ?? {
      ...key,
      readyCount: 0,
      cachedCount: 0,
      slowCount: 0,
      stalledCount: 0,
      failedCount: 0,
      offlineCount: 0,
      totalBootMs: 0,
      dataCount: 0,
      totalDataMs: 0,
    };
    if (report.outcome === 'ready') {
      counter.readyCount += 1;
      counter.totalBootMs += report.ms;
    } else if (report.outcome === 'offline-cache') {
      counter.offlineCount += 1;
      counter.totalBootMs += report.ms;
    } else if (report.outcome === 'stalled') {
      counter.stalledCount += 1;
    } else if (report.outcome === 'network-failed') {
      counter.failedCount += 1;
    }
    if (report.outcome === 'ready' || report.outcome === 'offline-cache') {
      if (report.cached) counter.cachedCount += 1;
      if (report.dataMs !== undefined) {
        counter.dataCount += 1;
        counter.totalDataMs += report.dataMs;
      }
      if ((report.dataMs ?? report.ms) >= SLOW_LOAD_MS) counter.slowCount += 1;
    }
    this.loadCounters.set(id, counter);
  }

  // ------------------------------------------------------------- recording

  /** Express middleware: counts each request when its answer has gone out. */
  readonly middleware = (request: Request, response: Response, next: NextFunction) => {
    const startedAt = Date.now();
    response.on('finish', () => {
      void this.recordRequest(request as AuthedRequest, response.statusCode, Date.now() - startedAt).catch((error) =>
        this.warnOnce(`Request not counted: ${(error as Error).message}`),
      );
    });
    next();
  };

  private deviceSnapshot(headers: Record<string, string | string[] | undefined>): DeviceSnapshot {
    const meta = extractClientMeta(headers);
    const parsed = parseUserAgentDevice(meta.userAgent);
    let versionLabel: string | null = null;
    if (meta.client === 'IOS_APP' || meta.client === 'ANDROID_APP') {
      versionLabel = formatAppVersion(meta.appVersion, meta.appBuild);
    } else if (parsed.browserName && parsed.browserVersion) {
      versionLabel = `${parsed.browserName} ${parsed.browserVersion}`;
    }
    return {
      client: meta.client,
      appVersion: meta.appVersion,
      appBuild: meta.appBuild,
      deviceLabel: parsed.deviceLabel,
      versionLabel,
    };
  }

  private async recordRequest(request: AuthedRequest, httpStatus: number, durationMs: number, now = new Date()) {
    // The route as written, so a passenger's own link (/c/{code}) never reaches the monitor.
    const route = (request.route as { path?: unknown } | undefined)?.path;
    const path = typeof route === 'string' ? route : '(沒有對應的路徑)';
    if (!observed(path)) return;
    const place = await this.resolvePlace(request.ip);
    const info = this.deviceSnapshot(request.headers);
    const client = info.client;
    const scene = sceneOf(request.method, path);
    const source = sourceOf(path);
    const category = categoryOf(path);
    if (httpStatus === 429) this.noteRateLimited(request.ip ?? 'unknown', path, now.getTime());
    this.count({ day: hongKongDay(now), region: place.region, area: place.area, source, client, category }, httpStatus, durationMs);
    if (category === 'application') this.noteActivity(request, source, info, place, path, scene, now.getTime());
    if (category === 'health') return;
    telemetry.emit({
      type: 'request:end',
      source,
      category,
      method: request.method,
      path,
      status: httpStatus >= 400 ? 'error' : 'success',
      httpStatus,
      durationMs,
      region: place.region,
      client,
      device: info.deviceLabel,
      version: info.versionLabel,
      scene,
    });
  }

  private count(key: Omit<Counter, 'count' | 'errors' | 'clientErrors' | 'slow' | 'totalMs'>, httpStatus: number, durationMs: number) {
    const id = [key.day.toISOString(), key.region, key.area, key.source, key.client, key.category].join('|');
    const counter = this.counters.get(id) ?? { ...key, count: 0, errors: 0, clientErrors: 0, slow: 0, totalMs: 0 };
    counter.count += 1;
    if (httpStatus >= 500) counter.errors += 1;
    else if (httpStatus >= 400) counter.clientErrors += 1;
    if (durationMs >= SLOW_MS) counter.slow += 1;
    counter.totalMs += durationMs;
    this.counters.set(id, counter);
  }

  private noteActivity(
    request: AuthedRequest,
    source: TelemetrySource,
    info: DeviceSnapshot,
    place: Place,
    path: string,
    scene: string | null,
    at: number,
  ) {
    if (source === 'driver' && request.user) {
      const key = `driver:${request.user.id}`;
      const previous = this.activity.get(key);
      const resolvedScene = isPassiveScene(path) && previous?.scene ? previous.scene : scene;
      this.capActivity(key, at);
      this.activity.set(key, {
        kind: 'driver',
        userId: request.user.id,
        client: info.client,
        appVersion: info.appVersion,
        appBuild: info.appBuild,
        deviceLabel: info.deviceLabel,
        versionLabel: info.versionLabel,
        scene: resolvedScene,
        region: place.region,
        lastActivityAt: at,
      });
    } else if (source === 'passenger') {
      // Kept in memory only, to count one phone once; the address itself is not kept.
      const hash = createHash('sha256').update(`${request.ip}|${request.headers['user-agent'] ?? ''}`).digest('hex').slice(0, 16);
      const key = `passenger:${hash}`;
      this.capActivity(key, at);
      this.activity.set(key, {
        kind: 'passenger',
        client: info.client,
        deviceLabel: info.deviceLabel,
        versionLabel: info.versionLabel,
        scene,
        region: place.region,
        lastActivityAt: at,
      });
    }
  }

  private capActivity(incomingKey: string, now: number) {
    if (this.activity.has(incomingKey) || this.activity.size < MAX_ACTIVITY_ENTRIES) return;
    for (const [key, entry] of this.activity) {
      if (entry.lastActivityAt + PRESENCE_WINDOW_MS <= now) this.activity.delete(key);
    }
    if (this.activity.size < MAX_ACTIVITY_ENTRIES) return;
    // Prefer evicting the oldest anonymous passenger entry so signed-in driver presence is preserved.
    for (const [key, entry] of this.activity) {
      if (entry.kind === 'passenger') {
        this.activity.delete(key);
        return;
      }
    }
    const oldest = this.activity.keys().next().value;
    if (oldest !== undefined) this.activity.delete(oldest);
  }

  /** A driver opened the 通知 stream; returns what to call when it closes. */
  connect(userId: string, request: Request) {
    const id = Symbol(userId);
    const info = this.deviceSnapshot(request.headers);
    this.connections.set(id, {
      userId,
      client: info.client,
      appVersion: info.appVersion,
      appBuild: info.appBuild,
      deviceLabel: info.deviceLabel,
      versionLabel: info.versionLabel,
      region: '未知地區',
      connectedAt: Date.now(),
    });
    void this.resolvePlace(request.ip).then((place) => {
      const connection = this.connections.get(id);
      if (connection) connection.region = place.region;
    });
    return () => this.connections.delete(id);
  }

  // ---------------------------------------------------------------- writing

  /** Adds this instance's counts to the database and writes its live state. A failed write is retried next time. */
  async flush(now = new Date()) {
    const counters = [...this.counters.values()];
    const loadCounters = [...this.loadCounters.values()];
    this.counters = new Map();
    this.loadCounters = new Map();
    try {
      for (const counter of counters) {
        const { day, region, area, source, client, category } = counter;
        await this.prisma.observabilityRequestStat.upsert({
          where: { day_region_area_source_client_category: { day, region, area, source, client, category } },
          create: { ...counter, totalMs: BigInt(Math.round(counter.totalMs)) },
          update: {
            count: { increment: counter.count },
            errors: { increment: counter.errors },
            clientErrors: { increment: counter.clientErrors },
            slow: { increment: counter.slow },
            totalMs: { increment: BigInt(Math.round(counter.totalMs)) },
          },
        });
      }
      for (const counter of loadCounters) {
        const { day, area, region, client, page } = counter;
        await this.prisma.observabilityLoadStat.upsert({
          where: { day_area_region_client_page: { day, area, region, client, page } },
          create: {
            ...counter,
            totalBootMs: BigInt(Math.round(counter.totalBootMs)),
            totalDataMs: BigInt(Math.round(counter.totalDataMs)),
          },
          update: {
            readyCount: { increment: counter.readyCount },
            cachedCount: { increment: counter.cachedCount },
            slowCount: { increment: counter.slowCount },
            stalledCount: { increment: counter.stalledCount },
            failedCount: { increment: counter.failedCount },
            offlineCount: { increment: counter.offlineCount },
            totalBootMs: { increment: BigInt(Math.round(counter.totalBootMs)) },
            dataCount: { increment: counter.dataCount },
            totalDataMs: { increment: BigInt(Math.round(counter.totalDataMs)) },
          },
        });
      }
      const presence = this.presence(now.getTime());
      await this.prisma.observabilityInstance.upsert({
        where: { id: this.instanceId },
        create: { id: this.instanceId, startedAt: this.startedAt, updatedAt: now, presence: presence as unknown as Prisma.InputJsonValue, streams: presence.connections.length },
        update: { updatedAt: now, presence: presence as unknown as Prisma.InputJsonValue, streams: presence.connections.length },
      });
      if (now.getTime() - this.lastCleanup > CLEANUP_MS) {
        this.lastCleanup = now.getTime();
        const cutoff = new Date(hongKongDay(now).getTime() - KEEP_DAYS * 86_400_000);
        await this.prisma.observabilityRequestStat.deleteMany({ where: { day: { lt: cutoff } } });
        await this.prisma.observabilityLoadStat.deleteMany({ where: { day: { lt: cutoff } } });
        await this.prisma.observabilityInstance.deleteMany({ where: { updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } } });
      }
      this.write = { status: 'ok', at: now.toISOString() };
    } catch (error) {
      // Put the counts back to add them next time; a counter written already before the failure may count twice.
      this.mergeBack(counters);
      this.mergeBackLoads(loadCounters);
      this.write = { status: 'error', at: now.toISOString() };
      this.warnOnce(`Observability write failed: ${(error as Error).message}`);
    }
  }

  private mergeBackLoads(counters: LoadCounter[]) {
    for (const counter of counters) {
      const id = [counter.day.toISOString(), counter.area, counter.region, counter.client, counter.page].join('|');
      const current = this.loadCounters.get(id);
      if (!current) {
        this.loadCounters.set(id, counter);
        continue;
      }
      current.readyCount += counter.readyCount;
      current.cachedCount += counter.cachedCount;
      current.slowCount += counter.slowCount;
      current.stalledCount += counter.stalledCount;
      current.failedCount += counter.failedCount;
      current.offlineCount += counter.offlineCount;
      current.totalBootMs += counter.totalBootMs;
      current.dataCount += counter.dataCount;
      current.totalDataMs += counter.totalDataMs;
    }
  }

  private mergeBack(counters: Counter[]) {
    for (const counter of counters) {
      const id = [counter.day.toISOString(), counter.region, counter.area, counter.source, counter.client, counter.category].join('|');
      const current = this.counters.get(id);
      if (!current) {
        this.counters.set(id, counter);
        continue;
      }
      current.count += counter.count;
      current.errors += counter.errors;
      current.clientErrors += counter.clientErrors;
      current.slow += counter.slow;
      current.totalMs += counter.totalMs;
    }
  }

  private presence(now: number): PresenceState {
    for (const [key, entry] of this.activity) if (entry.lastActivityAt + PRESENCE_WINDOW_MS <= now) this.activity.delete(key);
    return { activity: [...this.activity.values()], connections: [...this.connections.values()] };
  }

  // --------------------------------------------------------------- reading

  /** Every instance written in the last 45 seconds, this one included. */
  private async liveInstances(now: Date) {
    const rows = await this.prisma.observabilityInstance.findMany({ where: { updatedAt: { gt: new Date(now.getTime() - INSTANCE_FRESH_MS) } } });
    const states = rows.filter((row) => row.id !== this.instanceId).map((row) => row.presence as unknown as PresenceState);
    return { count: new Set([...rows.map((row) => row.id), this.instanceId]).size, states: [this.presence(now.getTime()), ...states] };
  }

  /**
   * 即時在線用戶, as Master Travel groups it: per part and browser, how many were active in the
   * last 5 minutes and how many have the page open now (a 通知 stream), with their regions.
   * A driver seen on two instances counts once.
   */
  private presenceSummary(states: PresenceState[], now: number) {
    // Passenger pages have no id to match across instances; one seen on two instances counts twice.
    const activity = new Map<string, Activity>();
    let anonymous = 0;
    for (const state of states) {
      for (const entry of state.activity) {
        if (entry.lastActivityAt + PRESENCE_WINDOW_MS <= now) continue;
        const key = entry.userId ? `driver:${entry.userId}` : `passenger:${(anonymous += 1)}`;
        const known = activity.get(key);
        if (!known || known.lastActivityAt < entry.lastActivityAt) activity.set(key, entry);
      }
    }
    const connections = states.flatMap((state) => state.connections);
    const group = (entries: { kind?: string; client: Client; region: string }[]) => {
      const result: Record<string, { count: number; regions: Record<string, number> }> = {};
      for (const entry of entries) {
        const key = `${entry.kind ?? 'driver'}:${entry.client}`;
        const bucket = (result[key] ??= { count: 0, regions: {} });
        bucket.count += 1;
        bucket.regions[entry.region] = (bucket.regions[entry.region] ?? 0) + 1;
      }
      return result;
    };
    return { activity: group([...activity.values()]), connections: group(connections), windowMs: PRESENCE_WINDOW_MS, activityEntries: [...activity.values()], connectionEntries: connections };
  }

  /**
   * Everything the page shows that is not a live event; read again every 15 seconds. This
   * instance's own counts are written first; another instance's are at most 15 seconds behind.
   */
  async snapshot(now = new Date()) {
    await this.flush(now);
    const day = hongKongDay(now);
    // The day's start in real time: 00:00 in Hong Kong is 16:00 UTC the day before.
    const since = new Date(day.getTime() - 8 * 60 * 60 * 1000);
    const [instances, regions, areas, regionMetrics, clients, loadsByClient, loadsByArea, loadsByRegion, loadsByPage, business, sms, services] = await Promise.all([
      this.liveInstances(now),
      this.prisma.observabilityRequestStat.groupBy({ by: ['region', 'source', 'client'], where: { day }, _sum: { count: true } }),
      this.prisma.observabilityRequestStat.groupBy({
        by: ['area'],
        where: { day, category: 'application' },
        _sum: { count: true, errors: true, clientErrors: true, slow: true, totalMs: true },
      }),
      this.prisma.observabilityRequestStat.groupBy({
        by: ['region', 'area'],
        where: { day, category: 'application' },
        _sum: { count: true, errors: true, clientErrors: true, slow: true, totalMs: true },
      }),
      this.prisma.observabilityRequestStat.groupBy({ by: ['client', 'source'], where: { day, category: 'application' }, _sum: { count: true } }),
      this.prisma.observabilityLoadStat.groupBy({
        by: ['client'],
        where: { day },
        _sum: {
          readyCount: true,
          cachedCount: true,
          slowCount: true,
          stalledCount: true,
          failedCount: true,
          offlineCount: true,
          totalBootMs: true,
          dataCount: true,
          totalDataMs: true,
        },
      }),
      this.prisma.observabilityLoadStat.groupBy({
        by: ['area'],
        where: { day },
        _sum: {
          readyCount: true,
          cachedCount: true,
          slowCount: true,
          stalledCount: true,
          failedCount: true,
          offlineCount: true,
          totalBootMs: true,
          dataCount: true,
          totalDataMs: true,
        },
      }),
      this.prisma.observabilityLoadStat.groupBy({
        by: ['region', 'area'],
        where: { day },
        _sum: {
          readyCount: true,
          cachedCount: true,
          slowCount: true,
          stalledCount: true,
          failedCount: true,
          offlineCount: true,
          totalBootMs: true,
          dataCount: true,
          totalDataMs: true,
        },
      }),
      this.prisma.observabilityLoadStat.groupBy({
        by: ['page'],
        where: { day },
        _sum: {
          readyCount: true,
          cachedCount: true,
          slowCount: true,
          stalledCount: true,
          failedCount: true,
          offlineCount: true,
          totalBootMs: true,
          dataCount: true,
          totalDataMs: true,
        },
      }),
      this.business(since),
      this.sms(since),
      this.services(),
    ]);
    const formatLoadRow = (sum: {
      readyCount: number | null;
      cachedCount: number | null;
      slowCount: number | null;
      stalledCount: number | null;
      failedCount: number | null;
      offlineCount: number | null;
      totalBootMs: bigint | null;
      dataCount: number | null;
      totalDataMs: bigint | null;
    }) => {
      const ready = sum.readyCount ?? 0;
      const offline = sum.offlineCount ?? 0;
      const openings = ready + offline;
      const dataCount = sum.dataCount ?? 0;
      return {
        openings,
        cached: sum.cachedCount ?? 0,
        slow: sum.slowCount ?? 0,
        stalled: sum.stalledCount ?? 0,
        failed: sum.failedCount ?? 0,
        offline,
        avgBootMs: openings ? Math.round(Number(sum.totalBootMs ?? 0) / openings) : null,
        avgDataMs: dataCount ? Math.round(Number(sum.totalDataMs ?? 0) / dataCount) : null,
      };
    };
    const presence = this.presenceSummary(instances.states, now.getTime());
    const streams = presence.connectionEntries.length;
    return {
      type: 'snapshot' as const,
      day: day.toISOString().slice(0, 10),
      checkedAt: now.toISOString(),
      instances: instances.count,
      write: this.write,
      presence: { activity: presence.activity, connections: presence.connections, windowMs: presence.windowMs },
      regions: regions.map((row) => ({ region: row.region, source: row.source, client: row.client, count: row._sum.count ?? 0 })),
      areas: areas.map((row) => {
        const count = row._sum.count ?? 0;
        return {
          area: row.area,
          count,
          errors: row._sum.errors ?? 0,
          clientErrors: row._sum.clientErrors ?? 0,
          slow: row._sum.slow ?? 0,
          averageMs: count ? Math.round(Number(row._sum.totalMs ?? 0) / count) : null,
        };
      }),
      regionMetrics: regionMetrics
        .map((row) => {
          const count = row._sum.count ?? 0;
          return {
            region: row.region,
            area: row.area,
            count,
            errors: row._sum.errors ?? 0,
            clientErrors: row._sum.clientErrors ?? 0,
            slow: row._sum.slow ?? 0,
            averageMs: count ? Math.round(Number(row._sum.totalMs ?? 0) / count) : null,
          };
        })
        .sort((a, b) => b.count - a.count),
      clients: clients.map((row) => ({ client: row.client, source: row.source, count: row._sum.count ?? 0 })),
      loads: {
        byClient: loadsByClient.map((row) => ({ client: row.client, ...formatLoadRow(row._sum) })),
        byArea: loadsByArea.map((row) => ({ area: row.area, ...formatLoadRow(row._sum) })),
        byRegion: loadsByRegion
          .map((row) => ({ region: row.region, area: row.area, ...formatLoadRow(row._sum) }))
          .sort((a, b) => b.openings + b.stalled - (a.openings + a.stalled)),
        byPage: loadsByPage.map((row) => ({ page: row.page, ...formatLoadRow(row._sum) })),
      },
      business,
      sms,
      abuse: await this.abuseSnapshot(now),
      streams: { open: streams, capacity: instances.count * STREAMS_PER_INSTANCE, perInstance: STREAMS_PER_INSTANCE },
      services,
    };
  }

  private noteRateLimited(ip: string, path: string, nowMs: number) {
    const key = `${ip}|${path}`;
    const existing = this.rateLimited.get(key);
    if (existing && nowMs - existing.lastAt < HOUR_MS) {
      existing.count += 1;
      existing.lastAt = nowMs;
      return;
    }
    if (this.rateLimited.size >= MAX_RATE_LIMITED_ENTRIES) {
      for (const [entryKey, entry] of this.rateLimited) {
        if (nowMs - entry.lastAt >= HOUR_MS) this.rateLimited.delete(entryKey);
      }
      if (this.rateLimited.size >= MAX_RATE_LIMITED_ENTRIES) {
        const oldest = this.rateLimited.keys().next().value;
        if (oldest !== undefined) this.rateLimited.delete(oldest);
      }
    }
    this.rateLimited.set(key, { ip, path, count: 1, lastAt: nowMs });
  }

  private async abuseSnapshot(now: Date) {
    const nowMs = now.getTime();
    for (const [entryKey, entry] of this.rateLimited) {
      if (nowMs - entry.lastAt >= HOUR_MS) this.rateLimited.delete(entryKey);
    }
    const rateLimitedTop = [...this.rateLimited.values()]
      .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)
      .slice(0, 20)
      .map((item) => ({ ip: item.ip, path: item.path, count: item.count, lastAt: new Date(item.lastAt).toISOString() }));

    const spamRows = await this.prisma.bookingRequest.findMany({
      where: { spamAt: { gte: new Date(nowMs - DAY_MS) } },
      select: { passengerContact: true, ip: true, spamAt: true },
    });
    const byKey = new Map<string, { phone: string; ip: string | null; count: number; lastAt: Date }>();
    for (const row of spamRows) {
      const key = `${row.passengerContact}|${row.ip ?? ''}`;
      const existing = byKey.get(key);
      const markedAt = row.spamAt ?? now;
      if (existing) {
        existing.count += 1;
        if (markedAt > existing.lastAt) existing.lastAt = markedAt;
      } else {
        byKey.set(key, { phone: row.passengerContact, ip: row.ip, count: 1, lastAt: markedAt });
      }
    }
    const spamBookings24h = [...byKey.values()]
      .sort((a, b) => b.count - a.count || b.lastAt.getTime() - a.lastAt.getTime())
      .slice(0, 20)
      .map((item) => ({ phone: this.maskPhone(item.phone), ip: item.ip, count: item.count, lastAt: item.lastAt.toISOString() }));

    return { rateLimitedTop, spamBookings24h };
  }

  /** Mask passenger phone numbers in the observability stream (visible to OPERATOR and SUPER_ADMIN). */
  private maskPhone(phone: string): string {
    const trimmed = phone.trim();
    const match = trimmed.match(/^(\+\d{1,4})\s*(\d+)$/);
    if (match) {
      const [, code, digits] = match;
      if (digits.length <= 4) return `${code} ****`;
      return `${code} ${digits.slice(0, 2)}****${digits.slice(-2)}`;
    }
    if (trimmed.length <= 4) return '****';
    return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`;
  }

  /** 業務即時數字 for the day so far, from the records themselves. */
  private async business(since: Date) {
    const [orders, claims, confirmed, completed, cancelled, bookings, users] = await Promise.all([
      this.prisma.order.count({ where: { createdAt: { gte: since } } }),
      this.prisma.orderClaim.groupBy({ by: ['result'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.order.count({ where: { passengerConfirmedAt: { gte: since } } }),
      this.prisma.order.count({ where: { completedAt: { gte: since } } }),
      this.prisma.order.count({ where: { cancelledAt: { gte: since } } }),
      this.prisma.bookingRequest.count({ where: { createdAt: { gte: since } } }),
      this.prisma.user.count({ where: { createdAt: { gte: since } } }),
    ]);
    const claimed = (result: string) => claims.find((row) => row.result === result)?._count ?? 0;
    return { orders, claimsWon: claimed('WON'), claimsLost: claimed('LOST'), confirmed, completed, cancelled, bookings, users };
  }

  /** 簡訊 sent today per provider and route, and when each last went out. */
  private async sms(since: Date) {
    const [today, lastSent] = await Promise.all([
      this.prisma.smsMessage.groupBy({ by: ['provider', 'route', 'status'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.smsMessage.groupBy({ by: ['provider', 'route'], where: { status: 'sent' }, _max: { createdAt: true } }),
    ]);
    return {
      today: today.map((row) => ({ provider: row.provider, route: row.route, status: row.status, count: row._count })),
      lastSent: lastSent.map((row) => ({ provider: row.provider, route: row.route, at: row._max.createdAt?.toISOString() ?? null })),
    };
  }

  /** 外部服務: the database's answer time from here, and whether pictures and videos can be stored. */
  private async services() {
    const started = Date.now();
    let database: { ok: boolean; ms: number | null } = { ok: true, ms: null };
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = { ok: true, ms: Date.now() - started };
    } catch {
      database = { ok: false, ms: null };
    }
    return { database, storage: { ok: this.storage.available } };
  }

  /** 乘客／司機訪問明細 for the super admin: each signed-in driver active or connected now, with their number. */
  async identities(now = new Date()) {
    const instances = await this.liveInstances(now);
    const presence = this.presenceSummary(instances.states, now.getTime());
    const byUser = new Map<
      string,
      {
        client: Client;
        appVersion: string | null;
        appBuild: number | null;
        deviceLabel: string | null;
        versionLabel: string | null;
        scene: string | null;
        region: string;
        connected: boolean;
        lastActivityAt: number | null;
      }
    >();
    for (const entry of presence.activityEntries) {
      if (entry.userId) {
        byUser.set(entry.userId, {
          client: entry.client,
          appVersion: entry.appVersion ?? null,
          appBuild: entry.appBuild ?? null,
          deviceLabel: entry.deviceLabel ?? null,
          versionLabel: entry.versionLabel ?? null,
          scene: entry.scene ?? null,
          region: entry.region,
          connected: false,
          lastActivityAt: entry.lastActivityAt,
        });
      }
    }
    for (const entry of presence.connectionEntries) {
      const known = byUser.get(entry.userId);
      byUser.set(entry.userId, {
        client: entry.client,
        appVersion: known?.appVersion ?? entry.appVersion ?? null,
        appBuild: known?.appBuild ?? entry.appBuild ?? null,
        deviceLabel: known?.deviceLabel ?? entry.deviceLabel ?? null,
        versionLabel: known?.versionLabel ?? entry.versionLabel ?? null,
        scene: known?.scene ?? null,
        region: known?.region ?? entry.region,
        connected: true,
        lastActivityAt: known?.lastActivityAt ?? null,
      });
    }
    const users = await this.prisma.user.findMany({
      where: { id: { in: [...byUser.keys()] } },
      select: { id: true, countryCode: true, phone: true, profile: { select: { name: true } } },
    });
    return {
      windowMs: PRESENCE_WINDOW_MS,
      users: users
        .map((user) => {
          const seen = byUser.get(user.id)!;
          return {
            userId: user.id,
            phone: `${user.countryCode} ${user.phone}`,
            name: user.profile?.name ?? null,
            client: seen.client,
            appVersion: seen.appVersion,
            appBuild: seen.appBuild,
            deviceLabel: seen.deviceLabel,
            versionLabel: seen.versionLabel,
            scene: seen.scene,
            region: seen.region,
            connected: seen.connected,
            lastActivityAt: seen.lastActivityAt ? new Date(seen.lastActivityAt).toISOString() : null,
          };
        })
        .sort((a, b) => (b.lastActivityAt ?? '').localeCompare(a.lastActivityAt ?? '')),
    };
  }

  private warnOnce(message: string) {
    const now = Date.now();
    const last = this.failureLogged.get(message) ?? 0;
    if (now - last < 10 * 60_000) return;
    if (this.failureLogged.size >= 200) {
      for (const [key, at] of this.failureLogged) {
        if (now - at >= 10 * 60_000) this.failureLogged.delete(key);
      }
    }
    this.failureLogged.set(message, now);
    this.logger.warn(message);
  }
}
