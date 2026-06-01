const DEFAULT_COUNTRY_CODE = '+91';
const NON_DIGIT_PATTERN = /\D/g;

export function normalizePhoneNumber(value: string) {
  const trimmed = value.trim();

  if (!trimmed) {
    return '';
  }

  const digits = trimmed.replaceAll(NON_DIGIT_PATTERN, '');

  if (digits.length === 0) {
    return '';
  }

  return `+${digits}`;
}

export function normalizePhoneNumberParts(countryCode: string, localNumber: string) {
  const country = normalizePhoneNumber(countryCode);
  const localDigits = localNumber.replaceAll(NON_DIGIT_PATTERN, '');

  if (!country || !localDigits) {
    return '';
  }

  return `${country}${localDigits}`;
}

export function splitPhoneNumber(value: string) {
  const normalized = normalizePhoneNumber(value);

  if (!normalized) {
    return {
      countryCode: DEFAULT_COUNTRY_CODE,
      localNumber: '',
    };
  }

  const digits = normalized.slice(1);
  const countryDigits = digits.length > 10 ? digits.slice(0, -10) : digits.slice(0, 2);
  const localDigits = digits.slice(countryDigits.length);

  return {
    countryCode: `+${countryDigits}`,
    localNumber: localDigits,
  };
}

export function isLikelyPhoneNumber(value: string) {
  const normalized = normalizePhoneNumber(value);
  const digitCount = normalized.slice(1).length;

  return digitCount >= 8 && digitCount <= 15;
}
