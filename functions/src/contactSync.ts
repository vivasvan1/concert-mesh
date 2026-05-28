export const CONTACT_SYNC_CHUNK_SIZE = 30;
export const CONTACT_SYNC_QUERY_CONCURRENCY = 10;

export type SyncedContactUser = {
  uid: string;
  displayName: string;
  phoneNumber: string;
  phoneNumberDisplay: string;
  publicKey: string;
  encryptionPublicKey: string;
};

export function chunkPhoneNumbers(
  phoneNumbers: string[],
  chunkSize = CONTACT_SYNC_CHUNK_SIZE,
) {
  const chunks: string[][] = [];
  for (let index = 0; index < phoneNumbers.length; index += chunkSize) {
    chunks.push(phoneNumbers.slice(index, index + chunkSize));
  }

  return chunks;
}

export async function queryContactChunks(
  phoneNumbers: string[],
  queryChunk: (chunk: string[]) => Promise<SyncedContactUser[]>,
  concurrency = CONTACT_SYNC_QUERY_CONCURRENCY,
) {
  const chunks = chunkPhoneNumbers(phoneNumbers);
  const users: SyncedContactUser[] = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < chunks.length) {
      const chunk = chunks[nextIndex];
      nextIndex += 1;
      users.push(...await queryChunk(chunk));
    }
  }

  const workerCount = Math.min(concurrency, chunks.length);
  await Promise.all(Array.from({ length: workerCount }, worker));

  return users;
}
