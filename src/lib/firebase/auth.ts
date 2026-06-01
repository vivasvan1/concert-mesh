import type { FirebaseAuthTypes } from '@react-native-firebase/auth';

import {
  getAuth,
  onAuthStateChanged,
  signInWithPhoneNumber,
  signOut,
} from '@react-native-firebase/auth';

export type PhoneConfirmationResult = FirebaseAuthTypes.ConfirmationResult;
export type FirebaseUser = FirebaseAuthTypes.User;

const firebaseAuth = getAuth();

export function observeFirebaseAuthState(
  listener: (user: FirebaseUser | null) => void,
) {
  return onAuthStateChanged(firebaseAuth, listener);
}

export function requestPhoneOtp(phoneNumber: string) {
  return signInWithPhoneNumber(firebaseAuth, phoneNumber);
}

export async function confirmPhoneOtp(
  confirmation: PhoneConfirmationResult,
  code: string,
) {
  return confirmation.confirm(code);
}

export function signOutFirebaseUser() {
  return signOut(firebaseAuth);
}
