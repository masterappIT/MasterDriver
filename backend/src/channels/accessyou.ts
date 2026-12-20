import type { AccessYouMode } from '../../generated/prisma';
import { SMS253_DEFAULT_TEMPLATE, type Fetch } from './sms253';

/**
 * AccessYou 易通訊 (accessyou.com): Hong Kong SMS OTP provider supporting both:
 * - Part E (`VERCODE`): GET https://vercode.<domain>/sms/sendsms-vercode.php (full UTF-8 msg)
 * - Part D (`OTP_TEMPLATE`): GET https://otp.<domain>/sms/sendsms-otp.php (tid + variables a-f)
 *
 * The real domain is hidden as `accessyou****.com` in the public PDF and supplied on account
 * activation, so admins paste the full endpoint URL. API `user`/`pwd` are separate from web login
 * and are passed on the GET query string; any error text is scrubbed so `pwd` is never logged.
 */
export const ACCESSYOU_DEFAULT_TEMPLATE = SMS253_DEFAULT_TEMPLATE;
export const ACCESSYOU_CODE_MINUTES = '10';

const ERROR_DESCRIPTIONS: Record<string, string> = {
  '101': '缺少登入資料',
  '102': '簡訊內容為空',
  '103': '手機號碼為空',
  '104': '伺服器 IP 未加入 AccessYou 白名單',
  '105': 'AccessYou 帳號或 API 帳密錯誤',
  '106': 'AccessYou 帳號已停用',
  '107': 'AccessYou 餘額不足',
  '108': '手機號碼格式錯誤',
  '887': '訊息傳送失敗',
  '888': 'AccessYou 系統錯誤',
  too_many_login_failure: '登入失敗次數過多，帳號已鎖定，請聯絡 AccessYou 解鎖',
};

export interface AccessYouSendInput {
  endpoint: string;
  mode: AccessYouMode;
  accountNo: string;
  apiUser: string;
  apiPwd: string;
  phone: string;
  senderId?: string;
  /** Used in VERCODE (Part E) mode. */
  msg?: string;
  /** Used in OTP_TEMPLATE (Part D) mode. */
  templateId?: string;
  codeVar?: string;
  code?: string;
  minutesVar?: string;
  minutes?: string;
}

export interface AccessYouResult {
  sent: boolean;
  code: string;
  messageId: string | null;
  errorMsg: string | null;
}

/** Resolves the full AccessYou endpoint URL without double-appending the script path or query string. */
export function accessYouUrl(endpoint: string, mode: AccessYouMode): string {
  const base = endpoint.trim().replace(/\?.*$/, '').replace(/\/+$/, '');
  if (/\.php$/i.test(base)) return base;
  const path = mode === 'OTP_TEMPLATE' ? '/sms/sendsms-otp.php' : '/sms/sendsms-vercode.php';
  return `${base}${path}`;
}

/**
 * Formats a destination number for AccessYou (PDF p.26 / p.79): country code + local number,
 * digits only, no "+" and no leading zero in the local part (e.g. 85291234567, 85361234567, 8613800138000).
 */
export function accessYouPhone(countryCode: string, phone: string): string {
  const cc = countryCode.replace(/\D/g, '');
  const local = phone.replace(/\D/g, '').replace(/^0+/, '');
  return `${cc}${local}`;
}

/** Removes the API password from any error text that may echo the request URL. */
export function scrubAccessYouError(text: string): string {
  return text.replace(/([?&]pwd=)[^&\s]*/gi, '$1***');
}

function xmlTag(xml: string, name: string): string | null {
  const match = new RegExp(`<${name}>\\s*(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))\\s*</${name}>`, 'i').exec(xml);
  if (!match) return null;
  const raw = (match[1] ?? match[2] ?? '').trim();
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function normalizeStatus(code: string, desc: string | null, messageId: string | null): AccessYouResult {
  const normalizedCode = code.trim();
  if (normalizedCode === '100') {
    return { sent: true, code: '100', messageId: messageId || null, errorMsg: null };
  }
  const fallback = ERROR_DESCRIPTIONS[normalizedCode] ?? ERROR_DESCRIPTIONS[normalizedCode.toLowerCase()] ?? null;
  return {
    sent: false,
    code: normalizedCode || 'UNKNOWN',
    messageId: messageId || null,
    errorMsg: desc ? scrubAccessYouError(desc) : fallback,
  };
}

/** Parses AccessYou XML, JSON, or plain-text numeric message ID responses. */
export function parseAccessYouResponse(body: string): AccessYouResult {
  const trimmed = body.trim();
  if (!trimmed) return { sent: false, code: 'EMPTY_RESPONSE', messageId: null, errorMsg: 'AccessYou 回應為空' };

  const xmlStatus = xmlTag(trimmed, 'msg_status');
  if (xmlStatus !== null) {
    return normalizeStatus(xmlStatus, xmlTag(trimmed, 'msg_status_desc'), xmlTag(trimmed, 'msg_id') ?? xmlTag(trimmed, 'msgid'));
  }

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const json = JSON.parse(trimmed) as Record<string, unknown>;
      const status = json.msg_status ?? json.status ?? json.code;
      const desc = json.msg_status_desc ?? json.desc ?? json.msg;
      const msgId = json.msg_id ?? json.msgid;
      if (status !== undefined && status !== null) {
        return normalizeStatus(
          String(status),
          desc !== undefined && desc !== null ? String(desc) : null,
          msgId !== undefined && msgId !== null ? String(msgId) : null,
        );
      }
    } catch {
      // Fall through to plain-text handling.
    }
  }

  if (
    Object.prototype.hasOwnProperty.call(ERROR_DESCRIPTIONS, trimmed) ||
    Object.prototype.hasOwnProperty.call(ERROR_DESCRIPTIONS, trimmed.toLowerCase())
  ) {
    return normalizeStatus(trimmed, null, null);
  }

  if (/^\d+$/.test(trimmed)) {
    return { sent: true, code: '100', messageId: trimmed, errorMsg: null };
  }

  const firstToken = trimmed.split(/\s+/)[0] ?? 'UNKNOWN';
  return normalizeStatus(firstToken, trimmed.slice(0, 200), null);
}

/** Builds the encoded HTTP GET URL for AccessYou Part D or Part E. */
export function buildAccessYouRequestUrl(input: AccessYouSendInput): string {
  const params: [string, string][] = [
    ['accountno', input.accountNo],
    ['user', input.apiUser],
    ['pwd', input.apiPwd],
    ['phone', input.phone],
  ];
  if (input.mode === 'OTP_TEMPLATE') {
    params.push(['tid', input.templateId ?? '']);
    params.push([input.codeVar || 'a', input.code ?? '']);
    if (input.minutesVar && input.minutes !== undefined) {
      params.push([input.minutesVar, input.minutes]);
    }
  } else {
    params.push(['msg', input.msg ?? '']);
  }
  if (input.senderId) {
    params.push(['from', input.senderId]);
  }
  const query = params.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');
  return `${accessYouUrl(input.endpoint, input.mode)}?${query}`;
}

/** Sends one OTP SMS through AccessYou via HTTP GET (AccessYou does not accept POST). */
export async function callAccessYou(fetchImpl: Fetch, input: AccessYouSendInput): Promise<AccessYouResult> {
  const url = buildAccessYouRequestUrl(input);
  let response: Awaited<ReturnType<Fetch>>;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    const message = error instanceof Error ? scrubAccessYouError(error.message) : 'AccessYou 連線失敗';
    throw new Error(message);
  }
  if (!response.ok) {
    return { sent: false, code: `HTTP_${response.status}`, messageId: null, errorMsg: `HTTP ${response.status}` };
  }
  const rawText = response.text ? await response.text() : JSON.stringify((await response.json().catch(() => ({}))) ?? {});
  return parseAccessYouResponse(rawText);
}
