import { openExternalUrl } from './native';

export interface TargetRouter {
  currentRoute: { value: { path: string; fullPath: string } };
  push(to: string): Promise<unknown> | unknown;
}

/**
 * Navigates from a clickable top announcement or popup ad.
 * - Safe single-slash paths (`/app/...`, `/guide/...`, `/support`, `/legal/...`) use SPA navigation.
 * - `https://` URLs open in the system browser on native App or a new tab on Web.
 */
export async function openAnnouncementTarget(
  target: string | null | undefined,
  router: TargetRouter,
  openExternal: (url: string) => Promise<boolean> = openExternalUrl,
): Promise<boolean> {
  const trimmed = target?.trim() ?? '';
  if (!trimmed) return false;
  if (/^https:\/\//i.test(trimmed)) {
    return openExternal(trimmed);
  }
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.includes('..') || /\s/.test(trimmed)) {
    return false;
  }
  const current = router.currentRoute.value;
  if (current.fullPath === trimmed || (!trimmed.includes('?') && current.path === trimmed)) {
    return true;
  }
  await router.push(trimmed);
  return true;
}
