import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(APP_DIR, '..');
const KEYS_DIR = path.join(APP_DIR, 'keys');
const DEFAULT_ENV_PATH = path.join(KEYS_DIR, 'asc.env');

const WORKSPACE_PATH = path.join(APP_DIR, 'ios', 'App', 'App.xcworkspace');
const EXPORT_OPTIONS_PATH = path.join(APP_DIR, 'ios', 'ExportOptions.plist');
const BUILD_DIR = path.join(APP_DIR, 'ios', 'build');
const ARCHIVE_PATH = path.join(BUILD_DIR, 'MasterDriver.xcarchive');
const EXPORT_PATH = path.join(BUILD_DIR, 'export');
const BUNDLE_ID = 'com.masterappinc.masterdriver';

const VALID_FLAGS = new Set(['--check', '--skip-sync', '--archive-only']);

function parseArgs(argv) {
  const flags = new Set();
  for (const arg of argv) {
    if (!VALID_FLAGS.has(arg)) {
      throw new Error(`不支援的參數：${arg}（可用：--check、--skip-sync、--archive-only）`);
    }
    flags.add(arg);
  }
  return {
    check: flags.has('--check'),
    skipSync: flags.has('--skip-sync'),
    archiveOnly: flags.has('--archive-only'),
  };
}

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const out = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

function resolveKeyPath(rawKeyPath, keyId) {
  const candidate = rawKeyPath?.trim() || `AuthKey_${keyId}.p8`;
  if (path.isAbsolute(candidate)) {
    return path.resolve(candidate);
  }
  const inKeysDir = path.resolve(KEYS_DIR, candidate);
  if (fs.existsSync(inKeysDir)) {
    return inKeysDir;
  }
  return path.resolve(REPO_ROOT, candidate);
}

function loadAscConfig() {
  const fileEnv = loadDotEnv(DEFAULT_ENV_PATH);
  const keyId = (process.env.ASC_KEY_ID || fileEnv.ASC_KEY_ID || '').trim();
  const issuerId = (process.env.ASC_ISSUER_ID || fileEnv.ASC_ISSUER_ID || '').trim();
  const rawKeyPath = process.env.ASC_KEY_PATH || fileEnv.ASC_KEY_PATH || '';

  const missing = [];
  if (!keyId) missing.push('ASC_KEY_ID');
  if (!issuerId) missing.push('ASC_ISSUER_ID');
  if (missing.length > 0) {
    throw new Error(
      `缺少 ${missing.join('、')}。請在環境變數或 ${path.relative(REPO_ROOT, DEFAULT_ENV_PATH)} 設定。`,
    );
  }

  const keyPath = resolveKeyPath(rawKeyPath, keyId);
  if (!fs.existsSync(keyPath)) {
    throw new Error(`找不到 App Store Connect 私鑰檔：${keyPath}`);
  }
  return { keyId, issuerId, keyPath };
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createAscJwt({ keyId, issuerId, keyPath }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      iss: issuerId,
      iat: now,
      exp: now + 300,
      aud: 'appstoreconnect-v1',
    }),
  );
  const signingInput = `${header}.${payload}`;
  const privateKey = fs.readFileSync(keyPath, 'utf8');
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  });
  return `${signingInput}.${base64Url(signature)}`;
}

async function checkAscConnection(config) {
  const token = createAscJwt(config);
  const url = `https://api.appstoreconnect.apple.com/v1/apps?filter[bundleId]=${encodeURIComponent(BUNDLE_ID)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`App Store Connect API 驗證失敗（HTTP ${res.status}）：${body.slice(0, 300)}`);
  }

  const data = await res.json();
  const app = data?.data?.[0];
  if (!app) {
    throw new Error(`API 驗證成功（HTTP ${res.status}），但找不到 Bundle ID：${BUNDLE_ID}`);
  }

  const name = app.attributes?.name || '(未命名)';
  const bundleId = app.attributes?.bundleId || BUNDLE_ID;
  console.log(`ASC API Key 驗證成功（HTTP ${res.status}）`);
  console.log(`- Key ID：${config.keyId}`);
  console.log(`- Issuer ID：${config.issuerId}`);
  console.log(`- App：${name} (${bundleId}, id=${app.id})`);
}

function assertProductionApiOrigin() {
  const apiOrigin = (process.env.VITE_API_ORIGIN || '').trim();
  if (!apiOrigin) return;
  if (/localhost|127\.0\.0\.1/i.test(apiOrigin)) {
    throw new Error(
      `偵測到 VITE_API_ORIGIN 指向本機（${apiOrigin}），已中止以免將本機 API 打進正式包。`,
    );
  }
}

function run(command, args, cwd = REPO_ROOT) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`指令失敗（exit ${result.status}）：${command} ${args.join(' ')}`);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadAscConfig();

  if (args.check) {
    await checkAscConnection(config);
    return;
  }

  if (!args.skipSync) {
    assertProductionApiOrigin();
    console.log('==> 建置並同步正式版前端資源至 iOS 專案...');
    run('npm', ['run', 'sync:app'], REPO_ROOT);
  }

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.rmSync(ARCHIVE_PATH, { recursive: true, force: true });

  const authArgs = [
    '-allowProvisioningUpdates',
    '-authenticationKeyPath',
    config.keyPath,
    '-authenticationKeyID',
    config.keyId,
    '-authenticationKeyIssuerID',
    config.issuerId,
  ];

  console.log('==> 正在執行 xcodebuild archive...');
  run('xcodebuild', [
    '-workspace',
    WORKSPACE_PATH,
    '-scheme',
    'App',
    '-configuration',
    'Release',
    '-destination',
    'generic/platform=iOS',
    '-archivePath',
    ARCHIVE_PATH,
    'archive',
    ...authArgs,
  ]);

  if (args.archiveOnly) {
    console.log(`==> Archive 完成：${path.relative(REPO_ROOT, ARCHIVE_PATH)}`);
    return;
  }

  fs.rmSync(EXPORT_PATH, { recursive: true, force: true });
  console.log('==> 正在上傳至 App Store Connect（TestFlight）...');
  run('xcodebuild', [
    '-exportArchive',
    '-archivePath',
    ARCHIVE_PATH,
    '-exportOptionsPlist',
    EXPORT_OPTIONS_PATH,
    '-exportPath',
    EXPORT_PATH,
    ...authArgs,
  ]);

  console.log('==> 已完成上傳至 App Store Connect，請稍候 Apple 處理 build。');
}

main().catch((err) => {
  console.error(`[upload-ios] ${err.message || err}`);
  process.exit(1);
});
