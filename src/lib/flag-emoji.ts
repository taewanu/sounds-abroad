export function flagEmoji(code: string): string {
  const offset = 0x1f1e6 - 'a'.charCodeAt(0);
  return String.fromCodePoint(code.charCodeAt(0) + offset, code.charCodeAt(1) + offset);
}
