import { describe, expect, it, vi } from 'vitest';

import {
  assertPublicUrlDestination,
  BlockedDestinationError,
  createPublicLookup,
  isPublicIpAddress,
} from '../../src/services/public-destination.service.js';

describe('public destination policy', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.168.1.1',
    '224.0.0.1',
    '::',
    '::1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
  ])('blocks non-public address %s', (address) => {
    expect(isPublicIpAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('allows public address %s', (address) => {
    expect(isPublicIpAddress(address)).toBe(true);
  });

  it('blocks a private literal before a request can start', async () => {
    await expect(
      assertPublicUrlDestination(new URL('http://127.0.0.1/admin')),
    ).rejects.toBeInstanceOf(BlockedDestinationError);
  });

  it('blocks a hostname if any resolved address is non-public', async () => {
    const resolveAddresses = vi.fn().mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
      { address: '10.0.0.4', family: 4 },
    ]);

    await expect(
      assertPublicUrlDestination(new URL('https://example.com'), resolveAddresses),
    ).rejects.toBeInstanceOf(BlockedDestinationError);
  });

  it('rechecks and blocks the exact DNS result used at connection time', async () => {
    const lookup = createPublicLookup(
      vi.fn().mockResolvedValue([{ address: '169.254.169.254', family: 4 }]),
    );

    const lookupResult = new Promise<void>((resolve, reject) => {
      lookup('example.com', { all: false, family: 0 }, (error) => {
        if (error === null) {
          resolve();
          return;
        }

        reject(error);
      });
    });

    await expect(lookupResult).rejects.toBeInstanceOf(BlockedDestinationError);
  });
});
