/**
 * Applies the resolved theme (`dark` | `light`) to `<html>` and the
 * `<meta name="theme-color">` tag, subscribing to OS changes when `'system'`.
 */

import { useEffect } from 'react';

import { resolveTheme } from '../storage/schema';
import type { ThemePreference } from '../storage/schema';

export function applyResolvedTheme(themePref: ThemePreference, prefersLight: boolean): void {
  if (typeof document === 'undefined') return;
  const resolved = resolveTheme(themePref, prefersLight);
  const root = document.documentElement;
  root.dataset.theme = resolved;
  root.classList.toggle('dark', resolved === 'dark');

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', resolved === 'light' ? '#F4F7FB' : '#070B0E');
  }
}

export function useDocumentTheme(themePref: ThemePreference): void {
  useEffect(() => {
    const hasMatchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function';
    const mediaQuery = hasMatchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    applyResolvedTheme(themePref, mediaQuery?.matches ?? false);

    if (themePref !== 'system' || !mediaQuery) return;
    const onChange = (event: MediaQueryListEvent): void =>
      applyResolvedTheme(themePref, event.matches);
    mediaQuery.addEventListener('change', onChange);
    return () => mediaQuery.removeEventListener('change', onChange);
  }, [themePref]);
}
