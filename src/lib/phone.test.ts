import {
  isLikelyPhoneNumber,
  normalizePhoneNumber,
  normalizePhoneNumberParts,
  splitPhoneNumber,
} from './phone';

describe('phone utilities', () => {
  it('normalizes a phone-like string to plus-prefixed digits', () => {
    expect(normalizePhoneNumber(' +91 98765-43210 ')).toBe('+919876543210');
    expect(normalizePhoneNumber('(415) 555 2671')).toBe('+4155552671');
    expect(normalizePhoneNumber('not a number')).toBe('');
  });

  it('combines country code and local number fields', () => {
    expect(normalizePhoneNumberParts('+91', '98765 43210')).toBe('+919876543210');
    expect(normalizePhoneNumberParts('91', '98765-43210')).toBe('+919876543210');
    expect(normalizePhoneNumberParts('+91', '')).toBe('');
  });

  it('splits normalized values back into editable fields', () => {
    expect(splitPhoneNumber('+919876543210')).toEqual({
      countryCode: '+91',
      localNumber: '9876543210',
    });
    expect(splitPhoneNumber('')).toEqual({
      countryCode: '+91',
      localNumber: '',
    });
  });

  it('validates plausible Firebase phone auth numbers', () => {
    expect(isLikelyPhoneNumber('+919876543210')).toBe(true);
    expect(isLikelyPhoneNumber('1234567')).toBe(false);
    expect(isLikelyPhoneNumber('+1234567890123456')).toBe(false);
  });
});
