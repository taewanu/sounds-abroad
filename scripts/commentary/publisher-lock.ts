import { mkdirSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

// All local checkouts write to the same store.
export function lockPublisher() {
  const lock = join(homedir(), '.sounds-abroad-commentary.lock');
  mkdirSync(lock, { mode: 0o700 });
  return { [Symbol.dispose]: () => rmdirSync(lock) };
}
