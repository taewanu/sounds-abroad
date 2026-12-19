import type { Track } from '@/lib/chart-schema';

// Tracks arrive in rank order, but published commentary can start at any rank.
export function firstCommentaryRank(tracks: Track[]): number | null {
  return tracks.find((track) => track.commentary)?.rank ?? null;
}
