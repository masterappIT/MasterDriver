import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = resolve(here, '../..');
const downloadDir = resolve(repoRoot, 'deploy/frontend/download');
const webPublicDir = resolve(repoRoot, 'web/public');

test('download page HTML and preview HTML use only absolute paths and existing assets', () => {
  const indexHtml = readFileSync(resolve(downloadDir, 'index.html'), 'utf8');
  const previewHtml = readFileSync(resolve(downloadDir, 'preview.html'), 'utf8');

  // Titles and descriptions in index.html and preview.html must match
  const titleRe = /<title>([^<]+)<\/title>/;
  const descRe = /<meta name="description" content="([^"]+)">/;
  assert.equal(indexHtml.match(titleRe)?.[1], previewHtml.match(titleRe)?.[1]);
  assert.equal(indexHtml.match(descRe)?.[1], previewHtml.match(descRe)?.[1]);

  // Every active href/src attribute (outside HTML comments) must be an absolute path (/... or https://...)
  for (const [name, rawHtml] of [
    ['index.html', indexHtml],
    ['preview.html', previewHtml],
  ] as const) {
    const html = rawHtml.replace(/<!--[\s\S]*?-->/g, '');
    const attrRe = /(?<![-\w])(?:href|src)="([^"]+)"/g;
    let m: RegExpExecArray | null;
    while ((m = attrRe.exec(html)) !== null) {
      const url = m[1];
      assert.ok(
        url.startsWith('/') || url.startsWith('https://'),
        `${name} must use absolute path, found relative "${url}"`,
      );
      if (url.startsWith('/download/') && url !== '/download/masterdriver.apk') {
        const fileOnDisk = resolve(downloadDir, url.slice('/download/'.length));
        assert.ok(existsSync(fileOnDisk), `${name} references missing asset ${url}`);
      } else if (url.startsWith('/') && !url.startsWith('/download')) {
        const fileOnDisk = resolve(webPublicDir, url.slice(1));
        assert.ok(existsSync(fileOnDisk), `${name} references missing root asset ${url}`);
      }
    }
  }

  // Every badge path inside the inline i18n dictionary must also be an absolute /download/badges/... path and exist
  const badgeMatches = indexHtml.match(/\/download\/badges\/[a-z0-9._-]+/gi) ?? [];
  assert.ok(badgeMatches.length >= 9, 'expected localized App Store, Google Play, and Android badge paths');
  for (const badgeUrl of badgeMatches) {
    const fileOnDisk = resolve(downloadDir, badgeUrl.slice('/download/'.length));
    assert.ok(existsSync(fileOnDisk), `missing badge file ${badgeUrl}`);
  }

  // No relative badge or apk paths left anywhere
  assert.ok(!indexHtml.includes('"badges/'), 'no relative badges/ path allowed');
  assert.ok(!indexHtml.includes("'badges/"), 'no relative badges/ path allowed');
  assert.ok(!indexHtml.includes('"masterdriver.apk"'), 'APK link must be /download/masterdriver.apk');
});

test('Universal Links AASA explicitly excludes /download and /download/*', () => {
  const aasa = JSON.parse(
    readFileSync(resolve(webPublicDir, '.well-known/apple-app-site-association'), 'utf8'),
  ) as {
    applinks: {
      details: Array<{
        paths: string[];
        components: Array<{ '/': string; exclude?: boolean }>;
      }>;
    };
  };
  const detail = aasa.applinks.details[0];
  assert.ok(detail.paths.includes('NOT /download'));
  assert.ok(detail.paths.includes('NOT /download/*'));
  assert.deepEqual(detail.components[0], { '/': '/download', exclude: true });
  assert.deepEqual(detail.components[1], { '/': '/download/*', exclude: true });
});

test('Android Digital Asset Links declares com.masterappinc.masterdriver with a valid SHA-256 fingerprint', () => {
  const links = JSON.parse(
    readFileSync(resolve(webPublicDir, '.well-known/assetlinks.json'), 'utf8'),
  ) as Array<{
    relation: string[];
    target: {
      namespace: string;
      package_name: string;
      sha256_cert_fingerprints: string[];
    };
  }>;
  assert.ok(Array.isArray(links) && links.length >= 1);
  const entry = links[0];
  assert.ok(entry.relation.includes('delegate_permission/common.handle_all_urls'));
  assert.equal(entry.target.namespace, 'android_app');
  assert.equal(entry.target.package_name, 'com.masterappinc.masterdriver');
  assert.ok(entry.target.sha256_cert_fingerprints.length >= 1);
  for (const fp of entry.target.sha256_cert_fingerprints) {
    assert.match(fp, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  }
});
