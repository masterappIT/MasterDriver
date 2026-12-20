import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

// Local development reads the repository's .env; real environments inject variables directly.
const envFile = resolve(__dirname, '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

async function bootstrap() {
  // Imported after .env is loaded so configuration sees it.
  const { AppModule } = await import('./app.module');
  const { loadConfig } = await import('./config');
  const { noStoreByDefault } = await import('./common/no-store');
  const config = loadConfig();

  // rawBody: MasterBox's webhook is checked against the exact bytes it signed (masterbox/masterbox-webhook.controller.ts).
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Behind web nginx (which restores the real IP via real_ip and passes a single X-Forwarded-For = $remote_addr; default 1 hop, configurable via TRUST_PROXY_HOPS).
  // Verify the exact hop count on HostKVM against live X-Forwarded-For headers after deploying.
  app.set('trust proxy', config.trustProxyHops);
  app.disable('x-powered-by');
  // Strict allowlist for Capacitor native App origins (capacitor://localhost, https://localhost).
  const allowedOrigins = new Set(config.corsOrigins);
  app.enableCors({
    origin(origin, callback) {
      callback(null, !origin || allowedOrigins.has(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-MD-Client', 'X-MD-App-Version', 'X-MD-App-Build'],
    maxAge: 86_400,
  });
  app.use(noStoreByDefault);
  // 數據流監控 counts every request when its answer has gone out.
  const { ObservabilityService } = await import('./observability/observability.service');
  app.use(app.get(ObservabilityService).middleware);
  // Room for uploading both Traditional and Simplified popup-ad images at once (up to 400 KB each, ~1.1 MB as base64).
  app.useBodyParser('json', { limit: '2mb' });
  app.setGlobalPrefix('api');
  app.enableShutdownHooks();
  await app.listen(config.port);
  new Logger('Bootstrap').log(`MasterDriver API listening on port ${config.port}`);
}

void bootstrap();
