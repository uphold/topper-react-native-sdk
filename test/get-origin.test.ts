import { describe, expect, it } from 'vitest';
import { getOrigin } from '../src/get-origin';

describe('getOrigin', () => {
  it.each([
    ['https://app.topperpay.com/order?bt=token#top', 'https://app.topperpay.com'],
    ['HTTPS://App.TopperPay.com/', 'https://app.topperpay.com'],
    ['http://localhost:3000/order', 'http://localhost:3000'],
    ['https://[::1]:3000/order', 'https://[::1]:3000']
  ])('gets the origin of %s', (url, origin) => {
    expect(getOrigin(url)).toBe(origin);
  });

  it.each([undefined, null, '', 'about:blank', '/order'])('returns `undefined` for %s', url => {
    expect(getOrigin(url)).toBeUndefined();
  });
});
