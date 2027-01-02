/**
 * Asking a machine at an address someone typed. Without limits such a form lets
 * a signed-in person make the server call its own inside services and read the answer.
 *
 * Allowed: machines on the school's network when DRAIS runs there, and public
 * addresses. Never the server itself or the hosting company's inside addresses.
 * An online server cannot reach a school's private network, so there private
 * addresses are refused at once with the reason.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const hosted = () => !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

export type AddressKind = 'own' | 'private' | 'public';
export function addressKind(ip: string): AddressKind {
  let s = ip.toLowerCase();
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) s = mapped[1];
  if (isIP(s) === 4) {
    const [a, b] = s.split('.').map(Number);
    if (a === 0 || a === 127 || a >= 224 || (a === 169 && b === 254)) return 'own';
    if (a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b < 128)) return 'private';
    return 'public';
  }
  if (isIP(s) === 6) {
    if (/^(fe[89ab]|ff)/.test(s) || /^[0:]+1?$/.test(s) || s.startsWith('::') || s.startsWith('64:ff9b')) return 'own';
    return /^f[cd]/.test(s) ? 'private' : 'public';
  }
  return 'own';
}

export interface DeviceAddress { protocol?: unknown; ip_address?: unknown; port?: unknown; api_url?: unknown }
export class DeviceAddressError extends Error {}
const refuse = (m: string): never => { throw new DeviceAddressError(m); };

/** The address in one piece, or an error a person can act on. Checks the form only. */
export function deviceUrl(d: DeviceAddress, path?: string): URL {
  const host = String(d.ip_address ?? '').trim(), port = Number(d.port ?? 80), protocol = String(d.protocol ?? 'http').toLowerCase(), rest = String(path ?? d.api_url ?? '/');
  if (protocol !== 'http' && protocol !== 'https') refuse('The protocol must be http or https.');
  if (!isIP(host) && !/^(?=.{1,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(host)) refuse('The machine address must be an IP address or a host name, without http:// or a path.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) refuse('The port must be a number from 1 to 65535.');
  if (!rest.startsWith('/') || rest.startsWith('//') || /[\s\\]/.test(rest)) refuse('The path must start with / and hold no spaces.');
  return new URL(`${protocol}://${isIP(host) === 6 ? `[${host}]` : host}:${port}${rest}`);
}

/** Where the address leads. Every answer of the name server counts: one bad one is enough. */
export async function checkDeviceUrl(url: URL): Promise<void> {
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => refuse('Device not found - check IP address'))).map((x) => x.address);
  for (const ip of ips) {
    const kind = addressKind(ip);
    if (kind === 'own' && process.env.NODE_ENV === 'production') refuse('That address belongs to the server, not to a machine.');
    if (kind === 'private' && hosted()) refuse("This is an address inside the school's own network. DRAIS online cannot reach it; use the relay program or DRAIS on a school computer.");
  }
}

/** Like fetch, but only to a machine, and never led on to another address by its answer. */
export async function fetchDevice(d: DeviceAddress, init: RequestInit = {}, path?: string): Promise<Response> {
  const url = deviceUrl(d, path);
  await checkDeviceUrl(url);
  return fetch(url, { ...init, redirect: 'manual', signal: init.signal ?? AbortSignal.timeout(10000) });
}
