import { promises as dns } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type AddressResolver = (hostname: string) => Promise<ResolvedAddress[]>;

export class BlockedDestinationError extends Error {
  readonly code = 'BLOCKED_DESTINATION';

  constructor() {
    super('Destination is not public.');
    this.name = 'BlockedDestinationError';
  }
}

const blockedIpv4Addresses = new BlockList();

for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blockedIpv4Addresses.addSubnet(network, prefix, 'ipv4');
}

const blockedIpv6Addresses = new BlockList();

for (const [network, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2001::', 32],
  ['2001:10::', 28],
  ['2001:20::', 28],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blockedIpv6Addresses.addSubnet(network, prefix, 'ipv6');
}

const globalIpv6Addresses = new BlockList();

globalIpv6Addresses.addSubnet('2000::', 3, 'ipv6');

function withoutIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);

  if (family === 4) {
    return !blockedIpv4Addresses.check(address, 'ipv4');
  }

  if (family === 6) {
    return (
      globalIpv6Addresses.check(address, 'ipv6') && !blockedIpv6Addresses.check(address, 'ipv6')
    );
  }

  return false;
}

export const resolveSystemAddresses: AddressResolver = async (hostname) =>
  dns.lookup(hostname, { all: true, verbatim: true });

function requirePublicAddresses(addresses: ResolvedAddress[]): ResolvedAddress[] {
  if (addresses.length === 0 || addresses.some(({ address }) => !isPublicIpAddress(address))) {
    throw new BlockedDestinationError();
  }

  return addresses;
}

export async function assertPublicUrlDestination(
  url: URL,
  resolveAddresses: AddressResolver = resolveSystemAddresses,
): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedDestinationError();
  }

  const hostname = withoutIpv6Brackets(url.hostname);

  if (isIP(hostname) !== 0) {
    if (!isPublicIpAddress(hostname)) {
      throw new BlockedDestinationError();
    }

    return;
  }

  requirePublicAddresses(await resolveAddresses(hostname));
}

function asLookupError(error: unknown): NodeJS.ErrnoException {
  if (error instanceof Error) {
    return error;
  }

  return new Error('Destination lookup failed.');
}

export function createPublicLookup(
  resolveAddresses: AddressResolver = resolveSystemAddresses,
): LookupFunction {
  return (hostname, options, callback) => {
    void resolveAddresses(hostname).then(
      (resolvedAddresses) => {
        try {
          const publicAddresses = requirePublicAddresses(resolvedAddresses);
          const requestedFamily = options.family ?? 0;
          const matchingAddresses =
            requestedFamily === 0
              ? publicAddresses
              : publicAddresses.filter(({ family }) => family === requestedFamily);

          if (matchingAddresses.length === 0) {
            throw new BlockedDestinationError();
          }

          if (options.all === true) {
            callback(null, matchingAddresses);
            return;
          }

          const selectedAddress = matchingAddresses[0];

          if (selectedAddress === undefined) {
            throw new BlockedDestinationError();
          }

          callback(null, selectedAddress.address, selectedAddress.family);
        } catch (error: unknown) {
          callback(asLookupError(error), '', 0);
        }
      },
      (error: unknown) => {
        callback(asLookupError(error), '', 0);
      },
    );
  };
}
