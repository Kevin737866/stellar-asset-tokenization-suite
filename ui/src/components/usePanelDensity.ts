'use client';

import { useEffect, useState } from 'react';
import { COMPACT_LAYOUT_QUERY, getPanelDensity, PanelDensity } from './panelLayout';

/**
 * React binding for the compact panel layout rules in `panelLayout.ts`.
 *
 * Returns the current {@link PanelDensity} and re-renders when the viewport
 * crosses the compact breakpoint. Safe during server rendering and in
 * environments without `matchMedia`: it falls back to the comfortable
 * layout.
 */
export function usePanelDensity(): PanelDensity {
  const [density, setDensity] = useState<PanelDensity>('comfortable');

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const sync = () => setDensity(getPanelDensity(window.innerWidth));
    sync();

    if (typeof window.matchMedia !== 'function') return;

    const query = window.matchMedia(COMPACT_LAYOUT_QUERY);
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', sync);
      return () => query.removeEventListener('change', sync);
    }
    // Safari < 14 exposes only the deprecated listener API.
    if (typeof query.addListener === 'function') {
      query.addListener(sync);
      return () => query.removeListener(sync);
    }
    return;
  }, []);

  return density;
}

export default usePanelDensity;
