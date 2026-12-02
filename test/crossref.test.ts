import { describe, it, expect } from 'vitest';
import {
  resolveDoi,
  searchWorks,
  searchJournals,
  searchFunders,
  getFunderWorks,
  normalizeDoi,
  normalizeFunderId,
  InputError,
  REPO,
} from '../src/core.js';
import worker, { normalizeProtocolVersion } from '../src/worker.js';
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import type { FetchText } from '../src/types.js';

const mockFetch = (payload: unknown, capture?: { url: string }): FetchText => {
  return async (url: string) => {
    if (capture) capture.url = url;
    return typeof payload === 'string' ? payload : JSON.stringify(payload);
  };
};

const SAMPLE_WORK = {
  DOI: '10.1038/nature12373',
  URL: 'https://doi.org/10.1038/nature12373',
  title: ['Nanometre-scale thermometry in a living cell'],
  type: 'journal-article',
  publisher: 'Springer Science and Business Media LLC',
  'container-title': ['Nature'],
  published: { 'date-parts': [[2013, 8, 1]] },
  author: [
    { given: 'G.', family: 'Kucsko', ORCID: 'http://orcid.org/0000-0001-0000-0001', affiliation: [{ name: 'Harvard University' }] },
  ],
  ISSN: ['0028-0836'],
  volume: '500',
  issue: '7460',
  page: '54-58',
  'is-referenced-by-count': 1500,
  'references-count': 30,
  license: [{ URL: 'https://www.springernature.com/gp/researchers/text-and-data-mining' }],
  funder: [{ name: 'National Science Foundation', DOI: '10.13039/100000001', award: ['PHY-12345'] }],
  abstract: '<jats:p>Precision <b>thermometry</b> inside living cells.</jats:p>',
};

describe('crossref-doi-scholarly-metadata-mcp core', () => {
  it('normalizes bare DOIs and full doi.org URLs and rejects invalid DOIs', () => {
    expect(normalizeDoi('https://doi.org/10.1038/nature12373')).toBe('10.1038/nature12373');
    expect(normalizeDoi('doi:10.1038/nature12373')).toBe('10.1038/nature12373');
    expect(() => normalizeDoi('not-a-doi')).toThrow(InputError);
  });

  it('normalizes numeric funder IDs and 10.13039 URIs', () => {
    expect(normalizeFunderId('100000001')).toBe('100000001');
    expect(normalizeFunderId('http://dx.doi.org/10.13039/100000001')).toBe('100000001');
    expect(() => normalizeFunderId('abc')).toThrow(InputError);
  });

  it('resolves a DOI and strips JATS XML tags from abstract', async () => {
    const cap = { url: '' };
    const res = await resolveDoi(mockFetch({ status: 'ok', message: SAMPLE_WORK }, cap), {
      doi: 'https://doi.org/10.1038/nature12373',
    });
    expect(cap.url).toContain('/works/10.1038%2Fnature12373');
    expect(res.work.doi).toBe('10.1038/nature12373');
    expect(res.work.published_date).toBe('2013-08-01');
    expect(res.work.abstract).toBe('Precision thermometry inside living cells.');
    expect(res.work.cited_by_count).toBe(1500);
    expect(res.summary).toContain('10.1038/nature12373');
  });

  it('searches Crossref works with filter, sort, and pagination', async () => {
    const cap = { url: '' };
    const res = await searchWorks(
      mockFetch({ status: 'ok', message: { 'total-results': 4200, items: [SAMPLE_WORK] } }, cap),
      { query: 'living cell thermometry', filter: 'type:journal-article', sort: 'is-referenced-by-count', order: 'desc', rows: 5, offset: 10 }
    );
    expect(cap.url).toContain('/works?');
    expect(cap.url).toContain('query=living+cell+thermometry');
    expect(cap.url).toContain('filter=type%3Ajournal-article');
    expect(cap.url).toContain('sort=is-referenced-by-count');
    expect(cap.url).toContain('offset=10');
    expect(res.total_results).toBe(4200);
    expect(res.works).toHaveLength(1);
  });

  it('rejects short search queries', async () => {
    await expect(searchWorks(mockFetch({ message: { items: [] } }), { query: 'a' })).rejects.toThrow(InputError);
    await expect(searchJournals(mockFetch({ message: { items: [] } }), { query: ' ' })).rejects.toThrow(InputError);
    await expect(searchFunders(mockFetch({ message: { items: [] } }), { query: 'x' })).rejects.toThrow(InputError);
  });

  it('searches Crossref journals and extracts DOI counts', async () => {
    const cap = { url: '' };
    const res = await searchJournals(
      mockFetch(
        {
          status: 'ok',
          message: {
            'total-results': 12,
            items: [
              {
                title: 'Nature',
                publisher: 'Springer Nature',
                ISSN: ['0028-0836', '1476-4687'],
                counts: { 'total-dois': 450000, 'current-dois': 12000, 'backfile-dois': 438000 },
                subjects: [{ name: 'Multidisciplinary' }],
              },
            ],
          },
        },
        cap
      ),
      { query: 'Nature', rows: 5 }
    );
    expect(cap.url).toContain('/journals?');
    expect(res.journals[0].title).toBe('Nature');
    expect(res.journals[0].total_dois).toBe(450000);
    expect(res.journals[0].subjects).toEqual(['Multidisciplinary']);
  });

  it('searches Open Funder Registry agencies', async () => {
    const cap = { url: '' };
    const res = await searchFunders(
      mockFetch(
        {
          status: 'ok',
          message: {
            'total-results': 3,
            items: [
              {
                id: '100000001',
                name: 'National Science Foundation',
                location: 'United States',
                'alt-names': ['NSF', 'USA NSF'],
                uri: 'http://dx.doi.org/10.13039/100000001',
              },
            ],
          },
        },
        cap
      ),
      { query: 'National Science Foundation' }
    );
    expect(cap.url).toContain('/funders?');
    expect(res.funders[0].id).toBe('100000001');
    expect(res.funders[0].alt_names).toContain('NSF');
  });

  it('lists works funded by a specific funder ID', async () => {
    const cap = { url: '' };
    const res = await getFunderWorks(
      mockFetch({ status: 'ok', message: { 'total-results': 900000, items: [SAMPLE_WORK] } }, cap),
      { funder_id: '10.13039/100000001', query: 'thermometry', rows: 3 }
    );
    expect(cap.url).toContain('/funders/100000001/works?');
    expect(cap.url).toContain('query=thermometry');
    expect(res.funder_id).toBe('100000001');
    expect(res.works).toHaveLength(1);
  });

  it('throws clean error on malformed upstream JSON', async () => {
    await expect(resolveDoi(mockFetch('bad-json'), { doi: '10.1038/nature12373' })).rejects.toThrow('malformed JSON');
  });

  it('handles empty search results cleanly', async () => {
    const res = await searchWorks(mockFetch({ status: 'ok', message: { 'total-results': 0, items: [] } }), {
      query: 'zzzznonexistent',
    });
    expect(res.works).toEqual([]);
    expect(res.summary).toContain('No Crossref works matched');
  });
});

describe('Cloudflare Worker HTTP and MCP protocol', () => {
  it('serves /health with ok true and server metadata', async () => {
    const res = await worker.fetch(new Request('https://example.workers.dev/health'));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; name: string; version: string };
    expect(body).toEqual({ ok: true, name: REPO, version: '1.0.0' });
  });

  it('serves HTML landing page on GET / and 405 on GET /mcp', async () => {
    const home = await worker.fetch(new Request('https://example.workers.dev/'));
    expect(home.status).toBe(200);
    expect(await home.text()).toContain(REPO);

    const getMcp = await worker.fetch(new Request('https://example.workers.dev/mcp', { method: 'GET' }));
    expect(getMcp.status).toBe(405);
  });

  it('normalizes future MCP protocol version 2026-07-28 down to LATEST_PROTOCOL_VERSION', () => {
    const req = new Request('https://example.workers.dev/mcp', {
      method: 'POST',
      headers: { 'Mcp-Protocol-Version': '2026-07-28' },
    });
    const norm = normalizeProtocolVersion(req);
    expect(norm.headers.get('mcp-protocol-version')).toBe(LATEST_PROTOCOL_VERSION);
  });

  it('handles MCP initialize and tools/list with Grade A read-only annotations', async () => {
    const initRes = await worker.fetch(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Mcp-Protocol-Version': '2026-07-28',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2026-07-28',
            capabilities: {},
            clientInfo: { name: 'vitest', version: '1.0.0' },
          },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as { result: { serverInfo: { name: string } } };
    expect(initJson.result.serverInfo.name).toBe(REPO);

    const listRes = await worker.fetch(
      new Request('https://example.workers.dev/mcp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          'Mcp-Protocol-Version': '2026-07-28',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      })
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as {
      result: { tools: Array<{ name: string; annotations?: Record<string, unknown> }> };
    };
    expect(listJson.result.tools).toHaveLength(5);
    for (const t of listJson.result.tools) {
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
      expect(t.annotations?.idempotentHint).toBe(true);
      expect(t.annotations?.openWorldHint).toBe(true);
    }
  });
});
