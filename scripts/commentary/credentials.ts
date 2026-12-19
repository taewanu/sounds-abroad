import { z } from 'zod';

import { BUCKET } from '../lib/object-store';

const Credentials = z.object({
  success: z.literal(true),
  result: z.object({
    accessKeyId: z.string().min(1),
    secretAccessKey: z.string().min(1),
    sessionToken: z.string().min(1),
  }),
});

export async function configureStore(stage: 'select' | 'publish') {
  const {
    R2_ACCOUNT_ID,
    COMMENTARY_R2_API_TOKEN,
    COMMENTARY_R2_ACCESS_KEY_ID,
    R2_PUBLIC_BASE_URL,
  } = process.env;
  if (
    !R2_ACCOUNT_ID ||
    !COMMENTARY_R2_API_TOKEN ||
    !COMMENTARY_R2_ACCESS_KEY_ID ||
    !R2_PUBLIC_BASE_URL
  ) {
    throw new Error('Missing commentary store configuration.');
  }
  const response = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${R2_ACCOUNT_ID}/r2/temp-access-credentials`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${COMMENTARY_R2_API_TOKEN}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        bucket: BUCKET,
        parentAccessKeyId: COMMENTARY_R2_ACCESS_KEY_ID,
        actions: stage === 'select' ? ['GetObject'] : ['GetObject', 'PutObject', 'CopyObject'],
        prefixes: ['commentary/v1/'],
        ttlSeconds: 300,
      }),
    },
  );
  if (!response.ok) throw new Error('Could not obtain commentary credentials.');
  const { result } = Credentials.parse(await response.json());
  process.env.R2_ACCESS_KEY_ID = result.accessKeyId;
  process.env.R2_SECRET_ACCESS_KEY = result.secretAccessKey;
  process.env.R2_SESSION_TOKEN = result.sessionToken;
}
