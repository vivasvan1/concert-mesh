import firestore from "@react-native-firebase/firestore";
import auth, { FirebaseAuthTypes } from "@react-native-firebase/auth";

import type { UserIdentity } from "../../types/domain";
import { logConcertNearbyDebug } from "../mesh/ConcertNearbyMeshModule";
import { normalizePhoneNumber } from "../../utils/phone";

type LookupUserResponse = {
  found: boolean;
  user?: {
    uid: string;
    displayName: string;
    phoneNumber: string;
    phoneNumberDisplay: string;
    publicKey?: string;
    encryptionPublicKey?: string;
  };
};

function waitForFirebaseAuthUser(timeoutMs = 3000): Promise<FirebaseAuthTypes.User | null> {
  const currentUser = auth().currentUser;
  if (currentUser) {
    return Promise.resolve(currentUser);
  }

  return new Promise((resolve) => {
    let unsubscribe: () => void = () => undefined;
    const timeout = setTimeout(() => {
      unsubscribe();
      resolve(auth().currentUser);
    }, timeoutMs);

    unsubscribe = auth().onAuthStateChanged((user) => {
      clearTimeout(timeout);
      unsubscribe();
      resolve(user);
    });
  });
}

async function ensureFirebaseAuth(caller: string) {
  const user = await waitForFirebaseAuthUser();
  logConcertNearbyDebug("[CONTACT-CHECK] firebase-auth-state", {
    caller,
    hasCurrentUser: Boolean(user),
    uid: user?.uid,
    phoneNumber: user?.phoneNumber,
  });

  if (!user) {
    return undefined;
  }

  await user.getIdToken(false).catch((err) => {
    logConcertNearbyDebug("[CONTACT-CHECK] firebase-auth-token-error", {
      caller,
      error: err instanceof Error ? err.message : String(err),
    });
    throw err;
  });
  return user;
}

export type FirebaseUserProfile = {
  uid: string;
  phoneNumber: string;
  phoneNumberDisplay: string;
  displayName: string;
  publicKey?: string;
  encryptionPublicKey?: string;
};

export async function upsertFirebaseUserProfile(user: UserIdentity) {
  logConcertNearbyDebug("[CONTACT-CHECK] firestore-upsert-start", {
    phoneNumber: user.phoneNumber,
    displayName: user.displayName,
    hasPublicKey: Boolean(user.publicKey),
    hasEncryptionPublicKey: Boolean(user.encryptionPublicKey),
  });
  const authUser = await ensureFirebaseAuth("upsertUserProfile");
  if (!authUser) {
    logConcertNearbyDebug("[CONTACT-CHECK] firestore-upsert-skip-unauthenticated", {
      phoneNumber: user.phoneNumber,
    });
    throw new Error("Firebase auth is not ready for upsertUserProfile.");
  }

  const profile = {
    phoneNumber: user.phoneNumber,
    phoneNumberDisplay: user.phoneNumberDisplay,
    displayName: user.displayName,
    publicKey: user.publicKey,
    encryptionPublicKey: user.encryptionPublicKey,
    discoverable: true,
    updatedAt: firestore.FieldValue.serverTimestamp(),
  };

  await firestore()
    .collection("users")
    .doc(authUser.uid)
    .set(
      {
        ...profile,
        createdAt: firestore.FieldValue.serverTimestamp(),
      },
      { merge: true },
    )
    .then(() => {
      logConcertNearbyDebug("[CONTACT-CHECK] firestore-user-upsert-success", {
        uid: authUser.uid,
        phoneNumber: user.phoneNumber,
      });
    });

  await firestore()
    .collection("phoneDirectory")
    .doc(user.phoneNumber)
    .set(
      {
        uid: authUser.uid,
        ...profile,
      },
      { merge: true },
    )
    .then(() => {
      logConcertNearbyDebug("[CONTACT-CHECK] firestore-directory-upsert-success", {
        uid: authUser.uid,
        phoneNumber: user.phoneNumber,
      });
    })
    .catch((err) => {
      logConcertNearbyDebug("[CONTACT-CHECK] firestore-upsert-error", {
        phoneNumber: user.phoneNumber,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    });
}

export async function lookupFirebaseUserByPhone(phoneNumber: string) {
  const normalizedPhoneNumber = normalizePhoneNumber(phoneNumber);
  logConcertNearbyDebug("[CONTACT-CHECK] firestore-lookup-normalized", {
    phoneNumber,
    normalizedPhoneNumber,
  });
  if (!normalizedPhoneNumber) {
    logConcertNearbyDebug("[CONTACT-CHECK] firestore-lookup-skip-empty");
    return undefined;
  }

  const authUser = await ensureFirebaseAuth("lookupUserByPhone");
  if (!authUser) {
    logConcertNearbyDebug("[CONTACT-CHECK] firestore-lookup-skip-unauthenticated", {
      normalizedPhoneNumber,
    });
    throw new Error("Firebase auth is not ready for lookupUserByPhone.");
  }

  logConcertNearbyDebug("[CONTACT-CHECK] firestore-directory-lookup-request", {
    normalizedPhoneNumber,
  });
  const snapshot = await firestore()
    .collection("phoneDirectory")
    .doc(normalizedPhoneNumber)
    .get()
    .catch((err) => {
      logConcertNearbyDebug("[CONTACT-CHECK] firestore-directory-lookup-error", {
        normalizedPhoneNumber,
        error: err instanceof Error ? err.message : String(err),
      });
      throw err;
    });

  if (!snapshot.exists) {
    logConcertNearbyDebug("[CONTACT-CHECK] firestore-directory-lookup-miss", {
      normalizedPhoneNumber,
    });
    return undefined;
  }

  const data = snapshot.data() as FirebaseUserProfile | undefined;
  const foundUser = data?.uid
    ? {
        uid: data.uid,
        displayName: data.displayName,
        phoneNumber: data.phoneNumber,
        phoneNumberDisplay: data.phoneNumberDisplay,
        publicKey: data.publicKey ?? "",
        encryptionPublicKey: data.encryptionPublicKey ?? "",
      }
    : undefined;

  logConcertNearbyDebug("[CONTACT-CHECK] firestore-directory-lookup-response", {
    normalizedPhoneNumber,
    found: Boolean(foundUser),
    uid: foundUser?.uid,
    hasEncryptionPublicKey: Boolean(foundUser?.encryptionPublicKey),
  });
  return foundUser;
}

export async function syncContactsToBackend(phoneNumbers: string[]) {
  const authUser = await ensureFirebaseAuth("syncContacts");
  if (!authUser) {
    throw new Error("Firebase auth is not ready for syncContacts.");
  }
  const users: FirebaseUserProfile[] = [];
  for (const phoneNumber of phoneNumbers) {
    const user = await lookupFirebaseUserByPhone(phoneNumber);
    if (user) {
      users.push(user);
    }
  }
  return users;
}

export async function sendMessageToFirebase(envelope: any, recipientId: string) {
  await firestore().collection("messages").add({
    envelope,
    recipientId,
    createdAt: firestore.FieldValue.serverTimestamp(),
  });
}

export async function loadFirebaseUsersByIds(userIds: string[]) {
  const uniqueUserIds = [...new Set(userIds.filter(Boolean))];
  const snapshots = await Promise.all(
    uniqueUserIds.map((userId) => firestore().collection("users").doc(userId).get()),
  );

  return snapshots
    .filter((snapshot) => snapshot.exists)
    .map(
      (snapshot) =>
        ({
          uid: snapshot.id,
          ...(snapshot.data() as Omit<FirebaseUserProfile, "uid">),
        }) satisfies FirebaseUserProfile,
    );
}
