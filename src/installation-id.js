import { randomUUID } from 'node:crypto';
const KEY = 'codex-accounts/chatgpt-installation';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Stable local OAuth agent-host identity, not a user/account identity. */
export async function installationId(credentials) {
  let id;
  await credentials.modifyRecord(KEY, record => {
    if (record !== undefined) {
      if (record.kind !== 'grant' || record.payload?.version !== 1 || !UUID.test(record.payload?.deviceId ?? '')) throw new Error('Invalid ChatGPT installation record');
      id = record.payload.deviceId;
      return undefined;
    }
    id = randomUUID();
    return { kind: 'grant', payload: { version: 1, deviceId: id } };
  });
  return id;
}
