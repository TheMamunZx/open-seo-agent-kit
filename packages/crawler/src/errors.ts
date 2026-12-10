/**
 * Open SEO Crawler — Error types
 *
 * Distinguishes security/validation failures from network failures and
 * cancellation, so callers can make correct policy decisions.
 */

/** Base class for all crawler errors. */
export class CrawlerError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The URL is invalid or not permitted by policy (before any connection). */
export class UrlValidationError extends CrawlerError {}

/** The resolved destination is forbidden (private, loopback, metadata, etc.). */
export class ForbiddenAddressError extends CrawlerError {
  /** The offending address, if known. */
  readonly address: string;
  /** The hostname that resolved to the address, if known. */
  readonly hostname: string;

  constructor(message: string, details: { address: string; hostname: string }) {
    super(message);
    this.address = details.address;
    this.hostname = details.hostname;
  }
}

/** DNS resolution failed or returned no usable addresses. */
export class DnsResolutionError extends CrawlerError {}

/** The response exceeded a configured resource limit. */
export class ResourceLimitError extends CrawlerError {}

/** The response used an unsupported or invalid encoding. */
export class ResponseEncodingError extends CrawlerError {}

/** Too many redirects, or a redirect loop was detected. */
export class RedirectError extends CrawlerError {}

/** A request timeout elapsed. */
export class RequestTimeoutError extends CrawlerError {}

/** The request was cancelled via AbortSignal. */
export class RequestCancelledError extends CrawlerError {
  constructor(message = 'Request was cancelled.', options?: ErrorOptions) {
    super(message, options);
  }
}
