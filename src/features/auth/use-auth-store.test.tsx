import { signOut } from '@react-native-firebase/auth';

import { hydrateAuth, signIn, useAuthStore } from './use-auth-store';

const mockedFirebaseSignOut = jest.mocked(signOut);

describe('auth store', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    signIn({ phoneNumber: '+919876543210', uid: 'firebase-user-1' });
  });

  it('hydrates a missing token without waiting on Firebase sign-out', () => {
    hydrateAuth();

    expect(useAuthStore.getState().status).toBe('signOut');
    expect(useAuthStore.getState().token).toBeNull();
    expect(mockedFirebaseSignOut).not.toHaveBeenCalled();
  });
});
