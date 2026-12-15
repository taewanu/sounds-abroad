import { createSeenFlag } from '@/lib/create-seen-flag';

// The commentary pulse keeps its original storage key; teaching-record decides when it is owed.
export const commentarySeen = createSeenFlag('sounds-abroad:commentary-hint-seen:v1');
