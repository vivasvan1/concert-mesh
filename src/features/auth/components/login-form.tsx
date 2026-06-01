import type { TokenType } from '@/lib/auth/utils';
import type { PhoneConfirmationResult } from '@/lib/firebase/auth';

import { useForm } from '@tanstack/react-form';
import * as React from 'react';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import * as z from 'zod';

import { Button, Input, Text, View } from '@/components/ui';
import { getFieldError } from '@/components/ui/form-utils';
import { confirmPhoneOtp, requestPhoneOtp } from '@/lib/firebase/auth';
import { isLikelyPhoneNumber, normalizePhoneNumberParts } from '@/lib/phone';

type LoginFormApi = ReturnType<typeof useLoginForm>;

const schema = z
  .object({
    countryCode: z
      .string()
      .min(1, 'Country code is required')
      .regex(/^\+\d{1,4}$/, 'Use a valid country code'),
    otpCode: z.string(),
    phoneNumber: z.string().min(1, 'Phone number is required'),
  })
  .superRefine((value, context) => {
    const normalizedPhoneNumber = normalizePhoneNumberParts(
      value.countryCode,
      value.phoneNumber,
    );

    if (!isLikelyPhoneNumber(normalizedPhoneNumber)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Enter a valid phone number.',
        path: ['phoneNumber'],
      });
    }
  });

export type FormType = z.infer<typeof schema>;

export type LoginFormProps = {
  onSubmit?: (data: TokenType) => void;
};

function useLoginForm(onSubmit: NonNullable<LoginFormProps['onSubmit']>) {
  const [confirmation, setConfirmation] = React.useState<PhoneConfirmationResult | null>(null);
  const [error, setError] = React.useState('');

  const form = useForm({
    defaultValues: {
      countryCode: '+91',
      otpCode: '',
      phoneNumber: '',
    },
    validators: {
      onChange: schema as any,
    },
    onSubmit: async ({ value }) => {
      setError('');

      const normalizedPhoneNumber = normalizePhoneNumberParts(
        value.countryCode,
        value.phoneNumber,
      );

      try {
        if (!confirmation) {
          const result = await requestPhoneOtp(normalizedPhoneNumber);
          setConfirmation(result);
          form.setFieldValue('otpCode', '');
          return;
        }

        const otpCode = value.otpCode.trim();

        if (otpCode.length < 4) {
          setError('Enter the verification code.');
          return;
        }

        const credential = await confirmPhoneOtp(confirmation, otpCode);
        const user = credential?.user;

        if (!user) {
          setError('Unable to verify phone number.');
          return;
        }

        onSubmit({
          phoneNumber: user.phoneNumber ?? normalizedPhoneNumber,
          uid: user.uid,
        });
      }
      catch (submitError) {
        setError(
          submitError instanceof Error
            ? submitError.message
            : 'Unable to verify phone number.',
        );
      }
    },
  });

  const resetPhoneNumber = React.useCallback(() => {
    setConfirmation(null);
    form.setFieldValue('otpCode', '');
    setError('');
  }, [form]);

  const validateAndSubmit = React.useCallback(() => {
    if (confirmation) {
      form.validateField('otpCode', 'change');
      if (form.getFieldValue('otpCode').trim().length < 4) {
        setError('Enter the verification code.');
        return;
      }
    }

    setError('');
    form.handleSubmit();
  }, [confirmation, form]);

  return {
    confirmation,
    error,
    form,
    resetPhoneNumber,
    validateAndSubmit,
  };
}

function PhoneFields({ confirmation, form }: Pick<LoginFormApi, 'confirmation' | 'form'>) {
  return (
    <View className="flex-row gap-3">
      <View className="flex-1">
        <form.Field
          name="countryCode"
          children={field => (
            <Input
              testID="country-code-input"
              label="Code"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChangeText={field.handleChange}
              keyboardType="phone-pad"
              autoComplete="tel-country-code"
              editable={!confirmation && !form.state.isSubmitting}
              error={getFieldError(field)}
            />
          )}
        />
      </View>
      <View className="flex-2">
        <form.Field
          name="phoneNumber"
          children={field => (
            <Input
              testID="phone-input"
              label="Phone number"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChangeText={field.handleChange}
              keyboardType="phone-pad"
              autoComplete="tel"
              editable={!confirmation && !form.state.isSubmitting}
              error={getFieldError(field)}
            />
          )}
        />
      </View>
    </View>
  );
}

function OtpField({ form }: Pick<LoginFormApi, 'form'>) {
  return (
    <form.Field
      name="otpCode"
      validators={{
        onChange: z.string().min(4, 'Enter the verification code.'),
      }}
      children={field => (
        <Input
          testID="otp-input"
          label="Verification code"
          value={field.state.value}
          onBlur={field.handleBlur}
          onChangeText={field.handleChange}
          keyboardType="number-pad"
          autoComplete="sms-otp"
          editable={!form.state.isSubmitting}
          error={getFieldError(field)}
        />
      )}
    />
  );
}

function AuthError({ error }: Pick<LoginFormApi, 'error'>) {
  if (!error) {
    return null;
  }

  return (
    <Text
      testID="auth-error"
      className="mb-2 text-sm text-danger-500 dark:text-danger-400"
    >
      {error}
    </Text>
  );
}

export function LoginForm({ onSubmit = () => {} }: LoginFormProps) {
  const {
    confirmation,
    error,
    form,
    resetPhoneNumber,
    validateAndSubmit,
  } = useLoginForm(onSubmit);

  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior="padding"
      keyboardVerticalOffset={10}
    >
      <View className="flex-1 justify-center p-4">
        <View className="items-center justify-center">
          <Text
            testID="form-title"
            className="pb-6 text-center text-4xl font-bold"
          >
            Sign in
          </Text>

          <Text className="mb-6 max-w-xs text-center text-gray-500">
            Enter your phone number to receive a OTP verification code.
          </Text>
        </View>

        <PhoneFields confirmation={confirmation} form={form} />

        {confirmation
          ? (
              <OtpField form={form} />
            )
          : null}

        <AuthError error={error} />

        <form.Subscribe
          selector={state => [state.isSubmitting]}
          children={([isSubmitting]) => (
            <Button
              testID="login-button"
              label={confirmation ? 'Verify and enter' : 'Send code'}
              onPress={validateAndSubmit}
              loading={isSubmitting}
            />
          )}
        />

        {confirmation
          ? (
              <Button
                testID="change-number-button"
                label="Change number"
                onPress={resetPhoneNumber}
                disabled={form.state.isSubmitting}
                variant="ghost"
              />
            )
          : null}
      </View>
    </KeyboardAvoidingView>
  );
}
