import type { Commentary } from '../../src/lib/chart-schema';
import { isBakeable } from '../../src/lib/commentary-store';
import withdrawals from './withdrawn.json';

const withdrawn: Record<string, string[]> = withdrawals;

export function isActiveCard(key: string, card: Commentary, now: Date) {
  return isBakeable(card, now) && !withdrawn[key]?.includes(card.generatedAt);
}
