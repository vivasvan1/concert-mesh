import type { LoginFormProps } from './login-form';

import { signInWithPhoneNumber } from '@react-native-firebase/auth';

import * as React from 'react';

import { confirmPhoneOtp } from '@/lib/firebase/auth';
import { cleanup, screen, setup, waitFor } from '@/lib/test-utils';
import { LoginForm } from './login-form';

jest.mock('@/lib/firebase/auth', () => {
  const actual = jest.requireActual('@/lib/firebase/auth');

  return {
    ...actual,
    confirmPhoneOtp: jest.fn(),
  };
});

afterEach(() => {
  cleanup();
  jest.clearAllMocks();
});

const onSubmitMock: jest.Mock<LoginFormProps['onSubmit']> = jest.fn();
const mockedSignInWithPhoneNumber = jest.mocked(signInWithPhoneNumber);
const mockedConfirmPhoneOtp = jest.mocked(confirmPhoneOtp);

describe('loginForm', () => {
  it('renders the phone auth form', async () => {
    setup(<LoginForm />);

    expect(await screen.findByTestId('form-title')).toBeOnTheScreen();
    expect(screen.getByTestId('country-code-input')).toBeOnTheScreen();
    expect(screen.getByTestId('phone-input')).toBeOnTheScreen();
  });

  it('keeps send code disabled until the phone number is plausible', async () => {
    const { user } = setup(<LoginForm />);

    await user.type(screen.getByTestId('phone-input'), '123');
    await user.press(screen.getByTestId('login-button'));

    expect(mockedSignInWithPhoneNumber).not.toHaveBeenCalled();
  });

  it('requests an OTP for a normalized phone number', async () => {
    const confirmation = { confirm: jest.fn() };
    mockedSignInWithPhoneNumber.mockResolvedValue(confirmation as never);

    const { user } = setup(<LoginForm />);

    await user.type(screen.getByTestId('phone-input'), '98765 43210');
    await user.press(screen.getByTestId('login-button'));

    await waitFor(() => {
      expect(mockedSignInWithPhoneNumber).toHaveBeenCalledWith(
        expect.anything(),
        '+919876543210',
      );
    });
    expect(await screen.findByTestId('otp-input')).toBeOnTheScreen();
  });

  it('confirms the OTP and submits the Firebase identity', async () => {
    const confirmation = { confirm: jest.fn() };
    mockedSignInWithPhoneNumber.mockResolvedValue(confirmation as never);
    mockedConfirmPhoneOtp.mockResolvedValue({
      user: {
        phoneNumber: '+919876543210',
        uid: 'firebase-user-1',
      },
    } as never);

    const { user } = setup(<LoginForm onSubmit={onSubmitMock} />);

    await user.type(screen.getByTestId('phone-input'), '98765 43210');
    await user.press(screen.getByTestId('login-button'));
    await screen.findByTestId('otp-input');
    await user.type(screen.getByTestId('otp-input'), '123456');
    await user.press(screen.getByTestId('login-button'));

    await waitFor(() => {
      expect(mockedConfirmPhoneOtp).toHaveBeenCalledWith(confirmation, '123456');
      expect(onSubmitMock).toHaveBeenCalledWith({
        phoneNumber: '+919876543210',
        uid: 'firebase-user-1',
      });
    });
  });

  it('allows changing the phone number after requesting a code', async () => {
    mockedSignInWithPhoneNumber.mockResolvedValue({ confirm: jest.fn() } as never);

    const { user } = setup(<LoginForm />);

    await user.type(screen.getByTestId('phone-input'), '98765 43210');
    await user.press(screen.getByTestId('login-button'));
    await screen.findByTestId('otp-input');

    await user.press(screen.getByTestId('change-number-button'));

    expect(screen.queryByTestId('otp-input')).not.toBeOnTheScreen();
  });
});
