import * as ExpoContacts from "expo-contacts";

import type { ContactsPermissionState, DeviceContact, FriendProfile } from "../../types/domain";
import { formatPhoneNumber, normalizePhoneNumber } from "../../utils/phone";

export async function requestContactsPermission(): Promise<ContactsPermissionState> {
  const existing = await ExpoContacts.getPermissionsAsync();
  if (existing.status === "granted") {
    return "granted";
  }

  const requested = await ExpoContacts.requestPermissionsAsync();
  return requested.status === "granted" ? "granted" : "denied";
}

export async function loadDeviceContacts(
  friends: FriendProfile[],
  query = "",
  pageSize = 40,
): Promise<DeviceContact[]> {
  const permission = await requestContactsPermission();
  if (permission !== "granted") {
    return [];
  }

  const trimmedQuery = query.trim();
  if (trimmedQuery.length < 2) {
    return [];
  }

  const response = await ExpoContacts.getContactsAsync({
    fields: [ExpoContacts.Fields.PhoneNumbers],
    name: trimmedQuery,
    pageSize,
    pageOffset: 0,
    sort: ExpoContacts.SortTypes.FirstName,
  });

  const seen = new Set<string>();
  const contacts: DeviceContact[] = [];

  for (const contact of response.data) {
    const label = contact.name?.trim() || "Unknown contact";
    for (const phone of contact.phoneNumbers ?? []) {
      const normalized = normalizePhoneNumber(phone.number ?? "");
      if (!normalized || seen.has(normalized)) {
        continue;
      }

      seen.add(normalized);
      const matchedFriend = friends.find((friend) => friend.phoneNumber === normalized);
      contacts.push({
        id: `${contact.id}:${normalized}`,
        displayName: label,
        phoneNumber: normalized,
        phoneNumberDisplay: formatPhoneNumber(normalized),
        matchStatus: matchedFriend ? "matched" : "invite",
        matchedFriendId: matchedFriend?.id,
      });
    }
  }

  return contacts.sort((left, right) => left.displayName.localeCompare(right.displayName));
}
