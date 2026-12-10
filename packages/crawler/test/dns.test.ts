/**
 * DNS security tests: per-connection validation, mixed-answer rejection,
 * rebinding, and exact private-target authorization.
 */
import { describe, it, expect } from 'vitest';
import { resolveAndValidate, createPinnedLookup } from '../src/dns.js';
import {
  DnsResolutionError,
  ForbiddenAddressError,
  RequestCancelledError,
} from '../src/errors.js';

describe('resolveAndValidate', () => {
  it('accepts a public DNS result', async () => {
    const resolved = await resolveAndValidate('example.com', {
      resolve: async () => ['93.184.216.34'],
    });
    expect(resolved.address).toBe('93.184.216.34');
    expect(resolved.family).toBe(4);
  });

  it('rejects a private DNS result', async () => {
    await expect(
      resolveAndValidate('evil.test', { resolve: async () => ['10.0.0.5'] })
    ).rejects.toBeInstanceOf(ForbiddenAddressError);
  });

  it('rejects a mixed public/private result (no silent selection)', async () => {
    await expect(
      resolveAndValidate('mixed.test', {
        resolve: async () => ['93.184.216.34', '127.0.0.1'],
      })
    ).rejects.toBeInstanceOf(ForbiddenAddressError);
  });

  it('rejects when ANY AAAA answer is forbidden', async () => {
    await expect(
      resolveAndValidate('v6mixed.test', {
        resolve: async () => ['93.184.216.34', 'fe80::1'],
      })
    ).rejects.toBeInstanceOf(ForbiddenAddressError);
  });

  it('rejects an empty DNS result', async () => {
    await expect(
      resolveAndValidate('empty.test', { resolve: async () => [] })
    ).rejects.toBeInstanceOf(DnsResolutionError);
  });

  it('wraps a failed DNS resolution', async () => {
    await expect(
      resolveAndValidate('fail.test', {
        resolve: async () => {
          throw new Error('SERVFAIL');
        },
      })
    ).rejects.toBeInstanceOf(DnsResolutionError);
  });

  it('revalidates on every fresh call (DNS rebinding)', async () => {
    let call = 0;
    const resolve = async (): Promise<string[]> => {
      call += 1;
      // First answer public, second answer private.
      return call === 1 ? ['93.184.216.34'] : ['127.0.0.1'];
    };

    const first = await resolveAndValidate('rebind.test', { resolve });
    expect(first.address).toBe('93.184.216.34');

    await expect(resolveAndValidate('rebind.test', { resolve })).rejects.toBeInstanceOf(
      ForbiddenAddressError
    );
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      resolveAndValidate('anything.test', { signal: controller.signal })
    ).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it('maps abort during resolution to RequestCancelledError (not DnsResolutionError)', async () => {
    const controller = new AbortController();
    const resolve = (_hostname: string): Promise<string[]> =>
      new Promise<string[]>((_resolve, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('cancelled')));
      });

    const promise = resolveAndValidate('slow.test', {
      resolve,
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toBeInstanceOf(RequestCancelledError);
  });

  it('resolves A-only (family 6 has no records)', async () => {
    const resolved = await resolveAndValidate('aonly.test', {
      dnsResolver: {
        resolve4: async () => ['93.184.216.34'],
        resolve6: async () => {
          throw Object.assign(new Error('queryAaaa ENODATA'), { code: 'ENODATA' });
        },
      },
    });
    expect(resolved).toEqual({ address: '93.184.216.34', family: 4 });
  });

  it('resolves AAAA-only (family 4 has no records)', async () => {
    const resolved = await resolveAndValidate('aaaaonly.test', {
      dnsResolver: {
        resolve4: async () => {
          throw Object.assign(new Error('queryA ENODATA'), { code: 'ENODATA' });
        },
        resolve6: async () => ['2606:4700:4700::1111'],
      },
    });
    expect(resolved.family).toBe(6);
    // Addresses are normalized to expanded IPv6 form.
    expect(resolved.address).toBe('2606:4700:4700:0:0:0:0:1111');
  });

  it('rejects when both families are unavailable', async () => {
    await expect(
      resolveAndValidate('none.test', {
        dnsResolver: {
          resolve4: async () => {
            throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' });
          },
          resolve6: async () => {
            throw Object.assign(new Error('ENODATA'), { code: 'ENODATA' });
          },
        },
      })
    ).rejects.toBeInstanceOf(DnsResolutionError);
  });

  it('rejects mixed public and forbidden answers across families', async () => {
    await expect(
      resolveAndValidate('mixed2.test', {
        dnsResolver: {
          resolve4: async () => ['93.184.216.34'],
          resolve6: async () => ['fe80::1'],
        },
      })
    ).rejects.toBeInstanceOf(ForbiddenAddressError);
  });

  it('classifies literal private IPs immediately', async () => {
    await expect(resolveAndValidate('127.0.0.1')).rejects.toBeInstanceOf(ForbiddenAddressError);
    await expect(resolveAndValidate('169.254.169.254')).rejects.toBeInstanceOf(
      ForbiddenAddressError
    );
  });

  it('authorizes an exact hostname + address only', async () => {
    const authorizedTargets = [{ hostname: 'localhost', addresses: ['127.0.0.1'] }];

    const ok = await resolveAndValidate('localhost', {
      resolve: async () => ['127.0.0.1'],
      authorizedTargets,
    });
    expect(ok.address).toBe('127.0.0.1');

    // Different address for the same hostname is still rejected.
    await expect(
      resolveAndValidate('localhost', {
        resolve: async () => ['127.0.0.2'],
        authorizedTargets,
      })
    ).rejects.toBeInstanceOf(ForbiddenAddressError);

    // Different hostname is still rejected.
    await expect(
      resolveAndValidate('other.test', {
        resolve: async () => ['127.0.0.1'],
        authorizedTargets,
      })
    ).rejects.toBeInstanceOf(ForbiddenAddressError);
  });
});

describe('createPinnedLookup', () => {
  it('validates inside the lookup callback and returns the validated address', async () => {
    const lookup = createPinnedLookup({ resolve: async () => ['93.184.216.34'] });
    const address = await new Promise<string>((resolve, reject) => {
      lookup('example.com', {}, (err, addr) => {
        if (err) reject(err);
        else resolve(addr as string);
      });
    });
    expect(address).toBe('93.184.216.34');
  });

  it('passes a validation error to the callback for forbidden answers', async () => {
    const lookup = createPinnedLookup({ resolve: async () => ['127.0.0.1'] });
    const error = await new Promise<Error>((resolve) => {
      lookup('evil.test', {}, (err) => resolve(err ?? new Error('no error')));
    });
    expect(error).toBeInstanceOf(ForbiddenAddressError);
  });
});
