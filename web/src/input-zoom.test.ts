import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

const WEB_ROOT = resolve(import.meta.dirname, '..');
const SRC_ROOT = join(WEB_ROOT, 'src');

interface CssRule {
  file: string;
  selector: string;
  body: string;
}

const FORM_CONTROL_SUBJECT =
  /(?:^|[\s>+~])(?:\.(?:input|select|textarea|line-input)|[.#][\w-]*(?:__input|__country|__custom-code|__number|__quote-note|__search)|(?:input|select|textarea))(?:\[[^\]]*\])*(?::(?!:)[\w-]+)*\s*$/;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseRules(file: string, rawCss: string): CssRule[] {
  const css = stripComments(rawCss);
  const rules: CssRule[] = [];
  let cursor = 0;

  while (cursor < css.length) {
    const open = css.indexOf('{', cursor);
    if (open === -1) break;
    const prelude = css.slice(cursor, open).trim();
    let depth = 1;
    let i = open + 1;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    const body = css.slice(open + 1, i - 1);
    if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
      rules.push(...parseRules(file, body));
    } else if (!prelude.startsWith('@')) {
      for (const rawSelector of prelude.split(',')) {
        const selector = rawSelector.trim().replace(/\s+/g, ' ');
        if (selector) rules.push({ file, selector, body });
      }
    }
    cursor = i;
  }

  return rules;
}

function collectStyleFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectStyleFiles(full));
    else if (entry.name.endsWith('.css') || entry.name.endsWith('.vue')) out.push(full);
  }
  return out;
}

function loadFontTokens(baseCss: string): Map<string, number> {
  const tokens = new Map<string, number>();
  const matches = baseCss.matchAll(/(--font-[\w-]+)\s*:\s*([\d.]+)px\b/g);
  for (const m of matches) tokens.set(m[1], Number(m[2]));
  return tokens;
}

function resolveFontSizePx(body: string, tokens: Map<string, number>): number | null {
  const matches = [...body.matchAll(/(?:^|;)\s*font-size\s*:\s*([^;]+)/gi)];
  if (!matches.length) return null;
  const raw = matches[matches.length - 1][1].trim().replace(/\s*!important\s*$/i, '');
  const px = raw.match(/^([\d.]+)px$/i);
  if (px) return Number(px[1]);
  const rem = raw.match(/^([\d.]+)rem$/i);
  if (rem) return Number(rem[1]) * 16;
  const cssVar = raw.match(/^var\((--font-[\w-]+)(?:\s*,\s*([\d.]+)px)?\)$/);
  if (cssVar) {
    if (tokens.has(cssVar[1])) return tokens.get(cssVar[1])!;
    if (cssVar[2]) return Number(cssVar[2]);
  }
  return null;
}

function collectAllRules(): { rules: CssRule[]; tokens: Map<string, number>; baseCss: string } {
  const baseCss = readFileSync(join(SRC_ROOT, 'styles', 'base.css'), 'utf8');
  const tokens = loadFontTokens(baseCss);
  const rules: CssRule[] = [];

  for (const file of collectStyleFiles(SRC_ROOT)) {
    const text = readFileSync(file, 'utf8');
    const rel = file.slice(WEB_ROOT.length + 1);
    if (file.endsWith('.css')) {
      rules.push(...parseRules(rel, text));
    } else {
      for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
        rules.push(...parseRules(rel, match[1]));
      }
    }
  }
  return { rules, tokens, baseCss };
}

test('viewport meta locks scale to prevent WebKit input-focus zoom', () => {
  const html = readFileSync(join(WEB_ROOT, 'index.html'), 'utf8');
  const metaMatch = html.match(/<meta\s+name="viewport"\s+content="([^"]+)"\s*\/?>/i);
  assert.ok(metaMatch, 'viewport meta tag must exist in web/index.html');
  const tokens = metaMatch[1].split(',').map((part) => part.trim().toLowerCase());
  assert.ok(tokens.includes('width=device-width'), 'viewport must set width=device-width');
  assert.ok(tokens.includes('initial-scale=1.0') || tokens.includes('initial-scale=1'), 'viewport must set initial-scale=1.0');
  assert.ok(tokens.includes('maximum-scale=1.0') || tokens.includes('maximum-scale=1'), 'viewport must set maximum-scale=1.0');
  assert.ok(tokens.includes('user-scalable=no'), 'viewport must set user-scalable=no');
});

test('base.css defines >= 16px baseline on native form controls and .amount-line > select', () => {
  const { rules, tokens } = collectAllRules();
  for (const tag of ['input', 'select', 'textarea']) {
    const match = rules.find((r) => r.file === 'src/styles/base.css' && r.selector === tag);
    assert.ok(match, `base.css must define baseline rule for ${tag}`);
    const size = resolveFontSizePx(match.body, tokens);
    assert.ok(size !== null && size >= 16, `base.css ${tag} font-size must be >= 16px, got ${size}`);
  }

  const amountSelect = rules.find((r) => r.file === 'src/styles/base.css' && r.selector === '.amount-line > select');
  assert.ok(amountSelect, 'base.css must define .amount-line > select');
  assert.match(amountSelect.body, /font-size\s*:\s*var\(--font-body\)/);
  const amountSelectSize = resolveFontSizePx(amountSelect.body, tokens);
  assert.ok(amountSelectSize !== null && amountSelectSize >= 16, `.amount-line > select must be >= 16px, got ${amountSelectSize}`);
});

test('no form control style rule sets font-size below 16px and hidden date inputs set >= 16px', () => {
  const { rules, tokens } = collectAllRules();
  const violations: string[] = [];

  for (const rule of rules) {
    if (rule.selector.includes('::placeholder') || rule.selector.includes('::-webkit-')) continue;
    if (!FORM_CONTROL_SUBJECT.test(rule.selector)) continue;
    const size = resolveFontSizePx(rule.body, tokens);
    if (size !== null && size < 16) {
      violations.push(`${rule.file} (${rule.selector}): ${size}px`);
    }
  }

  assert.deepEqual(violations, [], `Form controls with font-size < 16px trigger iOS auto-zoom:\n${violations.join('\n')}`);

  for (const requiredSelector of [
    '.home-flight__date-chip input',
    '.flights-page__date-chip input',
    '.pool-page__date input',
  ]) {
    const found = rules.find((r) => r.selector === requiredSelector);
    assert.ok(found, `expected rule for ${requiredSelector}`);
    const size = resolveFontSizePx(found.body, tokens);
    assert.ok(size !== null && size >= 16, `${requiredSelector} font-size must be >= 16px, got ${size}`);
  }
});
