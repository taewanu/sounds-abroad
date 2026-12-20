import { gzipSync, gunzipSync } from 'node:zlib';

export function packChart(json: string): string {
  return gzipSync(json).toString('base64');
}

export function unpackChart(packed: string): string {
  return gunzipSync(Buffer.from(packed, 'base64')).toString('utf8');
}
