/** Did a failed request certainly never reach the provider? A timeout or a dropped connection is not certain. */
export function neverArrived(error: any): boolean {
  const codes = [error?.code, error?.cause?.code, ...(error?.cause?.errors ?? []).map((e: any) => e?.code)];
  return codes.some((c) => ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'].includes(c));
}
