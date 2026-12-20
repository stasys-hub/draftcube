import { isTileInsideZone } from './geometry.js';
import type { ZoneNetwork, ZoneNetworkBadgeEdge } from './schema/diagram.js';

export { isTileInsideZone };

/** Ordered clockwise sequence of isometric diamond edges for zone network badges. */
export const ZONE_NETWORK_BADGE_EDGES: readonly ZoneNetworkBadgeEdge[] = [
  'bottom-right',
  'bottom-left',
  'top-left',
  'top-right'
];

/**
 * Returns the next isometric zone edge clockwise for positioning a network badge.
 *
 * @param current - Current badge edge (defaults to `'bottom-right'`).
 * @returns Next edge in clockwise order (`bottom-right` -> `bottom-left` -> `top-left` -> `top-right`).
 */
export const nextZoneNetworkBadgeEdge = (
  current: ZoneNetworkBadgeEdge = 'bottom-right'
): ZoneNetworkBadgeEdge => {
  const idx = ZONE_NETWORK_BADGE_EDGES.indexOf(current);
  const nextIdx = idx === -1 ? 0 : (idx + 1) % ZONE_NETWORK_BADGE_EDGES.length;
  return ZONE_NETWORK_BADGE_EDGES[nextIdx] ?? 'bottom-right';
};

/** Parsed IPv4 CIDR block represented as unsigned 32-bit integers. */
export interface ParsedIpv4Cidr {
  /** Masked network address as an unsigned 32-bit integer. */
  network: number;
  /** Subnet prefix length (`0..32`). */
  prefix: number;
  /** Subnet bitmask as an unsigned 32-bit integer. */
  mask: number;
  /** Normalized CIDR string (`<network>/<prefix>`). */
  raw: string;
}

const STRICT_OCTET_REGEX = /^(?:0|[1-9]\d{0,2})$/;
const IPV6_HEX_GROUP_REGEX = /^[0-9a-f]{1,4}$/i;

const formatIpv4 = (value: number): string => {
  const u = value >>> 0;
  return `${(u >>> 24) & 0xff}.${(u >>> 16) & 0xff}.${(u >>> 8) & 0xff}.${u & 0xff}`;
};

const prefixToMask = (prefix: number): number => {
  if (prefix <= 0) return 0;
  if (prefix >= 32) return 0xffffffff;
  return (0xffffffff << (32 - prefix)) >>> 0;
};

/**
 * Parses a dotted-quad IPv4 address string into an unsigned 32-bit integer.
 * Rejects leading zeros, out-of-range octets, and trailing garbage.
 *
 * @param ip - Candidate IPv4 address string.
 * @returns Unsigned 32-bit integer representation, or `null` if invalid.
 */
export const parseIpv4 = (ip: string): number | null => {
  const trimmed = ip.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 4) return null;

  let result = 0;
  for (const part of parts) {
    if (!STRICT_OCTET_REGEX.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    result = ((result << 8) | octet) >>> 0;
  }
  return result;
};

/**
 * Parses an IPv4 CIDR string (`a.b.c.d/p`) into its network address, prefix length, and mask.
 *
 * @param cidr - Candidate IPv4 CIDR notation string.
 * @returns Parsed CIDR structure, or `null` if invalid.
 */
export const parseIpv4Cidr = (cidr: string): ParsedIpv4Cidr | null => {
  const trimmed = cidr.trim();
  const parts = trimmed.split('/');
  if (parts.length !== 2) return null;

  const [ipPart, prefixPart] = parts;
  if (!ipPart || !prefixPart || !STRICT_OCTET_REGEX.test(prefixPart)) return null;

  const prefix = Number(prefixPart);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;

  const ipInt = parseIpv4(ipPart);
  if (ipInt === null) return null;

  const mask = prefixToMask(prefix);
  const network = (ipInt & mask) >>> 0;

  return {
    network,
    prefix,
    mask,
    raw: `${formatIpv4(network)}/${prefix}`
  };
};

// shortcut: IPv6 validation is syntax-only; full IPv6 bitmask renumbering deferred until requested.
const isValidIpv6 = (ip: string): boolean => {
  const trimmed = ip.trim();
  if (!trimmed.includes(':') || trimmed.includes(':::')) return false;

  const halves = trimmed.split('::');
  if (halves.length > 2) return false;

  const parseGroups = (segment: string, allowTrailingIpv4: boolean): number | null => {
    if (segment.length === 0) return 0;
    const parts = segment.split(':');
    let count = 0;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part) return null;
      if (allowTrailingIpv4 && i === parts.length - 1 && part.includes('.')) {
        if (parseIpv4(part) === null) return null;
        count += 2;
      } else {
        if (!IPV6_HEX_GROUP_REGEX.test(part)) return null;
        count += 1;
      }
    }
    return count;
  };

  if (halves.length === 2) {
    const leftCount = parseGroups(halves[0] ?? '', false);
    const rightCount = parseGroups(halves[1] ?? '', true);
    if (leftCount === null || rightCount === null) return false;
    return leftCount + rightCount < 8;
  }

  return parseGroups(trimmed, true) === 8;
};

/**
 * Checks whether an IPv4 address belongs to an IPv4 CIDR block.
 *
 * @param ip - Candidate IPv4 address string.
 * @param cidr - IPv4 CIDR block string.
 * @returns `true` when both inputs are valid IPv4/CIDR and `ip` is contained in `cidr`.
 */
export const isIpv4InCidr = (ip: string, cidr: string): boolean => {
  const ipInt = parseIpv4(ip);
  const parsedCidr = parseIpv4Cidr(cidr);
  if (ipInt === null || parsedCidr === null) return false;
  return (ipInt & parsedCidr.mask) >>> 0 === parsedCidr.network;
};

/**
 * Validates whether a string is a syntactically valid IPv4 or IPv6 address.
 *
 * @param ip - Candidate IP address string.
 * @returns `true` for valid IPv4 or IPv6 addresses.
 */
export const isValidIpAddress = (ip: string): boolean => {
  return parseIpv4(ip) !== null || isValidIpv6(ip);
};

/**
 * Validates whether a string is a syntactically valid IPv4 (`/0..32`) or IPv6 (`/0..128`) CIDR block.
 *
 * @param cidr - Candidate CIDR block string.
 * @returns `true` for valid IPv4 or IPv6 CIDR blocks.
 */
export const isValidCidr = (cidr: string): boolean => {
  if (parseIpv4Cidr(cidr) !== null) return true;

  const trimmed = cidr.trim();
  const parts = trimmed.split('/');
  if (parts.length !== 2) return false;
  const [ipPart, prefixPart] = parts;
  if (!ipPart || !prefixPart || !STRICT_OCTET_REGEX.test(prefixPart)) return false;

  const prefix = Number(prefixPart);
  return Number.isInteger(prefix) && prefix >= 0 && prefix <= 128 && isValidIpv6(ipPart);
};

/**
 * Rewrites an IPv4 address from `oldCidr` to `newCidr` while preserving its host bits.
 * Returns `null` when any input is invalid, `ip` is outside `oldCidr`, or the host bits
 * do not fit in `newCidr` (for example when narrowing a `/24` to a `/25`).
 *
 * @param ip - Existing IPv4 address string.
 * @param oldCidr - Previous IPv4 CIDR block.
 * @param newCidr - Target IPv4 CIDR block.
 * @returns Renumbered IPv4 address string, or `null` when renumbering is not possible.
 */
export const renumberIpv4InCidr = (ip: string, oldCidr: string, newCidr: string): string | null => {
  const ipInt = parseIpv4(ip);
  const oldParsed = parseIpv4Cidr(oldCidr);
  const newParsed = parseIpv4Cidr(newCidr);
  if (ipInt === null || oldParsed === null || newParsed === null) return null;

  if ((ipInt & oldParsed.mask) >>> 0 !== oldParsed.network) return null;

  const oldHostMask = ~oldParsed.mask >>> 0;
  const newHostMask = ~newParsed.mask >>> 0;
  const hostBits = (ipInt & oldHostMask) >>> 0;

  if ((hostBits & ~newHostMask) !== 0) return null;

  return formatIpv4((newParsed.network | hostBits) >>> 0);
};

/**
 * Formats a compact human-readable badge string for a zone's network metadata
 * (for example, `"VLAN 20 · 10.10.20.0/24"`, `"VLAN 10"`, or `"192.168.1.0/24"`).
 *
 * @param network - Optional zone network metadata.
 * @returns Formatted badge string, or `null` when neither VLAN ID nor CIDR is set.
 */
export const formatZoneNetworkBadge = (network?: ZoneNetwork): string | null => {
  if (!network) return null;
  const parts: string[] = [];
  if (network.vlanId !== undefined) {
    parts.push(`VLAN ${network.vlanId}`);
  }
  const cidr = network.cidr?.trim();
  if (cidr) {
    parts.push(cidr);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
};
