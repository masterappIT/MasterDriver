/**
 * 用戶編號 (2026-11-28): six characters of Crockford's Base32, made by the database (md_user_code in migration
 * 20261128120000_user_code). What someone types or reads out is taken the Crockford way: either case, spaces and
 * dashes left out, O read as 0 and I or L as 1.
 */
export function userCodeOf(text: string): string {
  return text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}
