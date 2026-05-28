import { describe, expect, it } from "bun:test";

import {
  chunkPhoneNumbers,
  queryContactChunks,
  type SyncedContactUser,
} from "./contactSync";

function createUser(phoneNumber: string): SyncedContactUser {
  return {
    uid: `user-${phoneNumber}`,
    displayName: phoneNumber,
    phoneNumber,
    phoneNumberDisplay: phoneNumber,
    publicKey: "",
    encryptionPublicKey: "",
  };
}

describe("contact sync chunk querying", () => {
  it("keeps Firestore in-query chunks within the 30-number limit", () => {
    const phoneNumbers = Array.from({ length: 73 }, (_, index) => `+91${index}`);

    expect(chunkPhoneNumbers(phoneNumbers).map((chunk) => chunk.length)).toEqual([
      30,
      30,
      13,
    ]);
  });

  it("queries large contact lists with bounded parallelism", async () => {
    const phoneNumbers = Array.from({ length: 301 }, (_, index) => `+91${index}`);
    let activeQueries = 0;
    let maxActiveQueries = 0;
    const chunkSizes: number[] = [];

    const users = await queryContactChunks(phoneNumbers, async (chunk) => {
      activeQueries += 1;
      maxActiveQueries = Math.max(maxActiveQueries, activeQueries);
      chunkSizes.push(chunk.length);

      await new Promise((resolve) => setTimeout(resolve, 1));

      activeQueries -= 1;
      return chunk.map(createUser);
    });

    expect(users).toHaveLength(301);
    expect(maxActiveQueries).toBeGreaterThan(1);
    expect(maxActiveQueries).toBeLessThanOrEqual(10);
    expect(chunkSizes.every((size) => size <= 30)).toBe(true);
  });
});
