type RecordType = 'MX' | 'A' | 'AAAA';
const typeCode = { MX: 15, A: 1, AAAA: 28 };
interface Answer { type: number; data: string }
interface DnsResponse { Status: number; TC?: boolean; Answer?: Answer[] }

// Send only the domain to the resolver. A failed lookup is distinct from
// an authoritative negative answer, so an outage never labels an address invalid.
export const mailDns = {
  async query(domain: string, type: RecordType, signal: AbortSignal): Promise<string[] | null> {
    const url = new URL('https://cloudflare-dns.com/dns-query');
    url.searchParams.set('name', domain);
    url.searchParams.set('type', type);
    const response = await fetch(url, {
      headers: { Accept: 'application/dns-json' }, signal, redirect: 'manual'
    });
    if (!response.ok) throw Error('Mail domain lookup failed');
    const data = await response.json<DnsResponse>();
    if (data.TC || (data.Status !== 0 && data.Status !== 3)) throw Error('Inconclusive mail domain lookup');
    if (data.Status === 3) return null;
    return (data.Answer ?? []).filter(record => record.type === typeCode[type]).map(record => record.data);
  }
};

export async function hasMailRoute(domain: string) {
  const signal = AbortSignal.timeout(4000);
  const mx = await mailDns.query(domain, 'MX', signal);
  if (!mx) return false;
  // A null MX (0 .) explicitly declines mail. Only a missing MX permits
  // fallback to an address record under RFC 5321 section 5.1.
  if (mx.length) return mx.some(record => /^\d+\s+[a-z0-9-][a-z0-9.-]*$/i.test(record));
  const ipv4 = await mailDns.query(domain, 'A', signal);
  if (ipv4?.length) return true;
  return !!(await mailDns.query(domain, 'AAAA', signal))?.length;
}
