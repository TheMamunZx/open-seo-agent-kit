/**
 * Open SEO Crawler — bounded TLS connection metadata.
 *
 * Captured from the established TLSSocket while it is open. No private keys,
 * full certificate chains, or session secrets are stored. Certificate
 * verification is never bypassed: if validation failed, the connection fails
 * as usual and only the typed error is surfaced.
 */

import type { TLSSocket } from 'node:tls';

/** Bounded, serializable TLS metadata. */
export interface TlsInfo {
  readonly protocol: string | null;
  readonly cipher: string | null;
  readonly validFrom: string | null;
  readonly validTo: string | null;
  readonly subjectAltName: string | null;
  /** Hostname verification result for this connection (never forced true). */
  readonly authorized: boolean;
  readonly authorizationError: string | null;
  readonly retrievedAt: Date;
}

/**
 * Extract TLS metadata from an established socket. Must be called while the
 * socket is open (e.g. in the response handler).
 */
export function extractTlsInfo(socket: TLSSocket, retrievedAt: Date): TlsInfo {
  let protocol: string | null = null;
  let cipher: string | null = null;
  let validFrom: string | null = null;
  let validTo: string | null = null;
  let subjectAltName: string | null = null;

  try {
    protocol = socket.getProtocol();
  } catch {
    /* unavailable */
  }
  try {
    cipher = socket.getCipher()?.name ?? null;
  } catch {
    /* unavailable */
  }
  try {
    const cert = socket.getPeerX509Certificate();
    if (cert) {
      validFrom = cert.validFrom;
      validTo = cert.validTo;
      subjectAltName = cert.subjectAltName ?? null;
    }
  } catch {
    /* unavailable */
  }

  const authorizationError = socket.authorizationError
    ? String(socket.authorizationError)
    : null;

  return {
    protocol,
    cipher,
    validFrom,
    validTo,
    subjectAltName,
    authorized: socket.authorized === true,
    authorizationError,
    retrievedAt,
  };
}
