/**
 * Compact mobile layout rules for the ownership and dividend panels.
 *
 * Drips Wave 11 — issue
 * [#436](https://github.com/Kevin737866/stellar-asset-tokenization-suite/issues/436):
 * `feat(ui-dashboard): Add a compact mobile layout for ownership and
 * dividend panels`.
 *
 * `OwnershipDashboard` and `DividendPanel` present wide, card-heavy
 * layouts. Below {@link COMPACT_LAYOUT_MAX_WIDTH_PX} they switch to a
 * compact density: summary values are abbreviated (with the exact value
 * kept in the element's `title` / `aria-label`), charts shrink, multi-column
 * detail grids collapse to two columns and action buttons go full width.
 *
 * This module holds the rules that need to be reasoned about (density
 * selection and compact number formatting) and is framework-free so it can
 * be unit-tested with the plain Node Jest setup. The React binding lives in
 * `usePanelDensity.ts`.
 *
 * ## Semantics
 *
 * - The breakpoint is inclusive: a 640 px viewport is `compact`, 641 px is
 *   `comfortable`. It matches Tailwind's `sm:` breakpoint so CSS-only
 *   responsive classes and the JS density agree.
 * - Density detection is defensive: a non-numeric, negative, zero, `NaN` or
 *   `Infinity` width is treated as `comfortable` (the safe, fully readable
 *   layout) instead of crashing.
 * - Formatting never throws and never returns `NaN`: unparseable values
 *   render as an em dash so a malformed portfolio cannot produce
 *   `$NaN` on a phone.
 */

/** Viewports at or below this width (in CSS pixels) use the compact layout. */
export const COMPACT_LAYOUT_MAX_WIDTH_PX = 640;

/** `matchMedia` query matching the compact layout. */
export const COMPACT_LAYOUT_QUERY = `(max-width: ${COMPACT_LAYOUT_MAX_WIDTH_PX}px)`;

export type PanelDensity = 'compact' | 'comfortable';

/**
 * Select the panel density for a viewport width in CSS pixels.
 *
 * Returns `compact` for widths in `(0, 640]` and `comfortable` for anything
 * wider — or for invalid input (`NaN`, `Infinity`, negative, zero, missing).
 */
export function getPanelDensity(viewportWidth: unknown): PanelDensity {
  if (typeof viewportWidth !== 'number' || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return 'comfortable';
  }
  return viewportWidth <= COMPACT_LAYOUT_MAX_WIDTH_PX ? 'compact' : 'comfortable';
}

interface CompactUnit {
  threshold: number;
  suffix: string;
}

const COMPACT_UNITS: readonly CompactUnit[] = [
  { threshold: 1_000_000_000, suffix: 'B' },
  { threshold: 1_000_000, suffix: 'M' },
  { threshold: 1_000, suffix: 'K' },
];

/**
 * Abbreviate a numeric amount for a narrow summary card: `999` → `999`,
 * `1_234` → `1.2K`, `12_345` → `12.3K`, `123_456` → `123K`, `1_234_567` →
 * `1.2M`. Invalid input (`NaN`, `Infinity`, `null`, `undefined`, `''`,
 * non-numeric text) renders as `—`.
 */
export function formatCompactAmount(value: unknown): string {
  const numeric =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  if (!Number.isFinite(numeric)) return '—';

  const sign = numeric < 0 ? '-' : '';
  const magnitude = Math.abs(numeric);

  if (magnitude < 1_000) {
    return `${sign}${magnitude.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }

  for (let index = 0; index < COMPACT_UNITS.length; index += 1) {
    const unit = COMPACT_UNITS[index];
    const scaled = magnitude / unit.threshold;
    if (scaled < 1) continue;

    // Keep the label short enough for a two-column mobile grid: one decimal
    // below 100 (1.2K), none from 100 up (123K).
    const fractionDigits = scaled >= 100 ? 0 : 1;
    const rounded = Number(scaled.toFixed(fractionDigits));

    // 999_999 must read `1.0M`, not `1000K`: promote to the larger unit.
    if (rounded >= 1_000 && index > 0) {
      const largerUnit = COMPACT_UNITS[index - 1];
      return `${sign}${(magnitude / largerUnit.threshold).toFixed(1)}${largerUnit.suffix}`;
    }

    return `${sign}${rounded.toFixed(fractionDigits)}${unit.suffix}`;
  }

  return `${sign}${magnitude.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

/**
 * Abbreviate a currency amount for a narrow summary card: `1_234.5` →
 * `$1.2K`. Invalid input renders as `—` (without a currency symbol so the
 * placeholder is never mistaken for a real $0).
 */
export function formatCompactCurrency(value: unknown, symbol = '$'): string {
  const formatted = formatCompactAmount(value);
  return formatted === '—' ? formatted : `${symbol}${formatted}`;
}
