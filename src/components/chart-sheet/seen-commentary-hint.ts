import { createSeenFlag } from '@/lib/create-seen-flag';

// One-time gate for the commentary-discovery pulse, persisted across sessions.
// It keeps its own key because its lesson never changed; when the pulse is owed
// is decided with the other cues in teaching-record.
export const commentarySeen = createSeenFlag('sounds-abroad:commentary-hint-seen:v1');
