import { DEFAULT_CHART_MODE, songsChartRows, type ChartMode } from './chart-mode';
import type { ChartTrack, Country, Track } from './chart-schema';
import { countryGem } from './select-gem';

/**
 * The track a shuffle landing starts in the country it drew: that country's
 * Local Gem, when the gem carries a preview.
 *
 * Null otherwise, and the landing then happens in silence, which is bearable
 * because the landing itself stays visible: the globe travels and the chart
 * changes. No eager track in the published payload lacked a preview when this
 * was written, so redrawing until something sounds would be machinery for a
 * case measured at zero.
 *
 * The one place the shuffle's choice is made, so playing another lens's answer
 * is a change here and nowhere else.
 */
export function shuffleSeat(country: Country | undefined): Track | null {
  if (!country) return null;
  const gem = countryGem(country)?.gem ?? null;
  return gem?.previewUrl ? gem : null;
}

/**
 * The mode a shuffle's seat plays in: the one on screen when that mode lists
 * the seat, otherwise the default, which lists every track. Playback carries a
 * mode its own track is missing from only as a defect, since next and prev
 * would then walk a list the track is not in.
 */
export function shuffleSeatMode(seat: ChartTrack, onScreen: ChartMode): ChartMode {
  return songsChartRows(onScreen, [seat], null).length > 0 ? onScreen : DEFAULT_CHART_MODE;
}
