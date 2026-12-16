import { isDisposableEmailDomain } from 'disposable-email-domains-js';

// Check whole labels only, including subdomains. These providers also operate
// under names not covered by the packaged list.
export function temporaryDomain(domain: string) {
  return isDisposableEmailDomain(domain) ||
    /(?:^|\.)(?:temp-mail\.io|tempmail\.(?:com|net|org))$/i.test(domain);
}
