// Core Crossref REST API logic shared by the Cloudflare Worker and local stdio transport.
import type { FetchText } from './types.js';

export const REPO = 'crossref-doi-scholarly-metadata-mcp';
export const CROSSREF_API_BASE = 'https://api.crossref.org';
export const FREE_SERVERS_URL = 'https://www.mcpstamp.com/free-servers/';
export const CHECK_URL = 'https://www.mcpstamp.com/check/';
export const SERVICES_URL = 'https://www.mcpstamp.com/services/#audit';
export const BUNDLE_URL = `https://mcp.zovo.one/buy/bundle?src=gh.${REPO}`;

export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InputError';
  }
}

interface CrossrefDateParts {
  'date-parts'?: number[][];
}

interface CrossrefAuthor {
  given?: string;
  family?: string;
  name?: string;
  ORCID?: string;
  affiliation?: Array<{ name?: string }>;
}

interface CrossrefWork {
  DOI?: string;
  URL?: string;
  title?: string[];
  subtitle?: string[];
  type?: string;
  publisher?: string;
  'container-title'?: string[];
  author?: CrossrefAuthor[];
  issued?: CrossrefDateParts;
  'published-print'?: CrossrefDateParts;
  'published-online'?: CrossrefDateParts;
  published?: CrossrefDateParts;
  ISSN?: string[];
  ISBN?: string[];
  volume?: string;
  issue?: string;
  page?: string;
  'is-referenced-by-count'?: number;
  'references-count'?: number;
  license?: Array<{ URL?: string; 'content-version'?: string }>;
  funder?: Array<{ name?: string; DOI?: string; award?: string[] }>;
  abstract?: string;
  subject?: string[];
}

interface CrossrefJournal {
  title?: string;
  publisher?: string;
  ISSN?: string[];
  subjects?: Array<{ name?: string; ASJC?: number }>;
  counts?: {
    'total-dois'?: number;
    'current-dois'?: number;
    'backfile-dois'?: number;
  };
  flags?: Record<string, boolean>;
}

interface CrossrefFunder {
  id?: string;
  name?: string;
  location?: string;
  'alt-names'?: string[];
  uri?: string;
}

interface CrossrefEnvelope<T> {
  status?: string;
  'message-type'?: string;
  message?: T;
}

interface CrossrefListMessage<T> {
  'total-results'?: number;
  'items-per-page'?: number;
  items?: T[];
}

function clampInt(val: number | undefined, fallback: number, min: number, max: number): number {
  if (val === undefined || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(val)));
}

function formatDateParts(dp?: CrossrefDateParts): string | null {
  const parts = dp?.['date-parts']?.[0];
  if (!parts || parts.length === 0) return null;
  return parts
    .map((p, idx) => (idx === 0 ? String(p) : String(p).padStart(2, '0')))
    .join('-');
}

function stripTags(html?: string): string | null {
  if (!html) return null;
  const cleaned = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || null;
}

function normalizeWork(w: CrossrefWork, includeAbstract = false) {
  const authors = (w.author ?? []).slice(0, 12).map((a) => ({
    name: (a.name ?? [a.given, a.family].filter(Boolean).join(' ').trim()) || 'Unknown',
    orcid: a.ORCID ?? null,
    affiliation: a.affiliation?.[0]?.name ?? null,
  }));

  const publishedDate =
    formatDateParts(w.published) ??
    formatDateParts(w.issued) ??
    formatDateParts(w['published-print']) ??
    formatDateParts(w['published-online']);

  const base = {
    doi: w.DOI ?? null,
    url: w.URL ?? (w.DOI ? `https://doi.org/${w.DOI}` : null),
    title: w.title?.[0] ?? null,
    type: w.type ?? null,
    publisher: w.publisher ?? null,
    container_title: w['container-title']?.[0] ?? null,
    published_date: publishedDate,
    authors,
    author_count: w.author?.length ?? 0,
    issn: w.ISSN ?? [],
    volume: w.volume ?? null,
    issue: w.issue ?? null,
    page: w.page ?? null,
    cited_by_count: w['is-referenced-by-count'] ?? 0,
    references_count: w['references-count'] ?? 0,
    licenses: (w.license ?? []).map((l) => l.URL).filter((u): u is string => Boolean(u)),
    funders: (w.funder ?? []).map((f) => ({
      name: f.name ?? null,
      doi: f.DOI ?? null,
      awards: f.award ?? [],
    })),
  };

  if (includeAbstract) {
    return {
      ...base,
      isbn: w.ISBN ?? [],
      subjects: w.subject ?? [],
      abstract: stripTags(w.abstract),
    };
  }
  return base;
}

export function normalizeDoi(input: string): string {
  let s = input.trim();
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  s = s.replace(/^doi:\s*/i, '');
  if (!/^10\.\d{4,9}\/\S+$/.test(s)) {
    throw new InputError(`Invalid DOI "${input}". Expected format like "10.1038/nature12373".`);
  }
  return s;
}

export function normalizeFunderId(input: string): string {
  let s = input.trim();
  s = s.replace(/^https?:\/\/(dx\.)?doi\.org\/10\.13039\//i, '');
  s = s.replace(/^10\.13039\//i, '');
  if (!/^\d{4,15}$/.test(s)) {
    throw new InputError(`Invalid funder_id "${input}". Expected numeric Crossref Funder Registry ID like "100000001".`);
  }
  return s;
}

async function fetchCrossref<T>(fetchText: FetchText, url: string, cacheTtl = 1800): Promise<T> {
  const raw = await fetchText(url, { cacheTtl });
  let parsed: CrossrefEnvelope<T>;
  try {
    parsed = JSON.parse(raw) as CrossrefEnvelope<T>;
  } catch {
    throw new Error('Upstream Crossref API returned malformed JSON.');
  }
  if (parsed.message === undefined) {
    throw new Error('Upstream Crossref API response missing message payload.');
  }
  return parsed.message;
}

export async function resolveDoi(fetchText: FetchText, args: { doi: string }) {
  if (!args.doi || !args.doi.trim()) {
    throw new InputError('doi is required.');
  }
  const doi = normalizeDoi(args.doi);
  const url = `${CROSSREF_API_BASE}/works/${encodeURIComponent(doi)}`;
  const work = await fetchCrossref<CrossrefWork>(fetchText, url, 3600);
  const record = normalizeWork(work, true);

  const summary = `Resolved DOI ${record.doi ?? doi}: "${record.title ?? 'Untitled'}" (${record.published_date ?? 'n/a'}, ${record.publisher ?? 'unknown publisher'}, ${record.cited_by_count} citations).`;
  return {
    summary,
    source: 'Crossref REST API (/works/{doi})',
    work: record,
  };
}

export async function searchWorks(
  fetchText: FetchText,
  args: {
    query: string;
    filter?: string;
    sort?: 'relevance' | 'published' | 'is-referenced-by-count' | 'created' | 'updated';
    order?: 'asc' | 'desc';
    rows?: number;
    offset?: number;
  }
) {
  const query = args.query?.trim();
  if (!query || query.length < 2) {
    throw new InputError('query must be at least 2 characters.');
  }
  const rows = clampInt(args.rows, 10, 1, 50);
  const offset = clampInt(args.offset, 0, 0, 10000);

  const qs = new URLSearchParams();
  qs.set('query', query);
  if (args.filter?.trim()) qs.set('filter', args.filter.trim());
  if (args.sort) qs.set('sort', args.sort);
  if (args.order) qs.set('order', args.order);
  qs.set('rows', String(rows));
  if (offset > 0) qs.set('offset', String(offset));

  const url = `${CROSSREF_API_BASE}/works?${qs.toString()}`;
  const msg = await fetchCrossref<CrossrefListMessage<CrossrefWork>>(fetchText, url, 1800);
  const works = (msg.items ?? []).map((w) => normalizeWork(w, false));
  const total = msg['total-results'] ?? works.length;

  const summary =
    works.length > 0
      ? `Found ${total.toLocaleString('en-US')} Crossref work(s) for "${query}" (showing ${works.length}). Top result: "${works[0].title ?? 'Untitled'}" (DOI ${works[0].doi ?? 'n/a'}, ${works[0].cited_by_count} citations).`
      : `No Crossref works matched "${query}".`;

  return {
    summary,
    source: 'Crossref REST API (/works)',
    query,
    total_results: total,
    rows,
    offset,
    works,
  };
}

export async function searchJournals(
  fetchText: FetchText,
  args: { query: string; rows?: number; offset?: number }
) {
  const query = args.query?.trim();
  if (!query || query.length < 2) {
    throw new InputError('query must be at least 2 characters.');
  }
  const rows = clampInt(args.rows, 10, 1, 50);
  const offset = clampInt(args.offset, 0, 0, 5000);

  const qs = new URLSearchParams();
  qs.set('query', query);
  qs.set('rows', String(rows));
  if (offset > 0) qs.set('offset', String(offset));

  const url = `${CROSSREF_API_BASE}/journals?${qs.toString()}`;
  const msg = await fetchCrossref<CrossrefListMessage<CrossrefJournal>>(fetchText, url, 3600);
  const journals = (msg.items ?? []).map((j) => ({
    title: j.title ?? null,
    publisher: j.publisher ?? null,
    issns: j.ISSN ?? [],
    total_dois: j.counts?.['total-dois'] ?? 0,
    current_dois: j.counts?.['current-dois'] ?? 0,
    backfile_dois: j.counts?.['backfile-dois'] ?? 0,
    subjects: (j.subjects ?? []).map((s) => s.name).filter((n): n is string => Boolean(n)),
  }));
  const total = msg['total-results'] ?? journals.length;

  const summary =
    journals.length > 0
      ? `Found ${total.toLocaleString('en-US')} Crossref journal(s) for "${query}" (showing ${journals.length}). Top match: "${journals[0].title ?? 'Untitled'}" (${journals[0].publisher ?? 'unknown publisher'}, ${journals[0].total_dois.toLocaleString('en-US')} DOIs).`
      : `No Crossref journals matched "${query}".`;

  return {
    summary,
    source: 'Crossref REST API (/journals)',
    query,
    total_results: total,
    rows,
    offset,
    journals,
  };
}

export async function searchFunders(
  fetchText: FetchText,
  args: { query: string; rows?: number; offset?: number }
) {
  const query = args.query?.trim();
  if (!query || query.length < 2) {
    throw new InputError('query must be at least 2 characters.');
  }
  const rows = clampInt(args.rows, 10, 1, 50);
  const offset = clampInt(args.offset, 0, 0, 5000);

  const qs = new URLSearchParams();
  qs.set('query', query);
  qs.set('rows', String(rows));
  if (offset > 0) qs.set('offset', String(offset));

  const url = `${CROSSREF_API_BASE}/funders?${qs.toString()}`;
  const msg = await fetchCrossref<CrossrefListMessage<CrossrefFunder>>(fetchText, url, 3600);
  const funders = (msg.items ?? []).map((f) => ({
    id: f.id ?? null,
    name: f.name ?? null,
    location: f.location ?? null,
    alt_names: f['alt-names'] ?? [],
    uri: f.uri ?? null,
  }));
  const total = msg['total-results'] ?? funders.length;

  const summary =
    funders.length > 0
      ? `Found ${total.toLocaleString('en-US')} Crossref funder(s) for "${query}" (showing ${funders.length}). Top match: ${funders[0].name ?? 'Unknown'} (ID ${funders[0].id ?? 'n/a'}, ${funders[0].location ?? 'n/a'}).`
      : `No Crossref funders matched "${query}".`;

  return {
    summary,
    source: 'Crossref REST API (/funders)',
    query,
    total_results: total,
    rows,
    offset,
    funders,
  };
}

export async function getFunderWorks(
  fetchText: FetchText,
  args: {
    funder_id: string;
    query?: string;
    filter?: string;
    sort?: 'relevance' | 'published' | 'is-referenced-by-count' | 'created' | 'updated';
    rows?: number;
    offset?: number;
  }
) {
  if (!args.funder_id || !args.funder_id.trim()) {
    throw new InputError('funder_id is required.');
  }
  const funderId = normalizeFunderId(args.funder_id);
  const rows = clampInt(args.rows, 10, 1, 50);
  const offset = clampInt(args.offset, 0, 0, 10000);

  const qs = new URLSearchParams();
  if (args.query?.trim()) qs.set('query', args.query.trim());
  if (args.filter?.trim()) qs.set('filter', args.filter.trim());
  if (args.sort) qs.set('sort', args.sort);
  qs.set('rows', String(rows));
  if (offset > 0) qs.set('offset', String(offset));

  const url = `${CROSSREF_API_BASE}/funders/${encodeURIComponent(funderId)}/works?${qs.toString()}`;
  const msg = await fetchCrossref<CrossrefListMessage<CrossrefWork>>(fetchText, url, 1800);
  const works = (msg.items ?? []).map((w) => normalizeWork(w, false));
  const total = msg['total-results'] ?? works.length;

  const summary =
    works.length > 0
      ? `Found ${total.toLocaleString('en-US')} work(s) funded by Crossref funder ${funderId} (showing ${works.length}). First result: "${works[0].title ?? 'Untitled'}" (DOI ${works[0].doi ?? 'n/a'}).`
      : `No Crossref works matched funder ${funderId} with the given filters.`;

  return {
    summary,
    source: 'Crossref REST API (/funders/{id}/works)',
    funder_id: funderId,
    total_results: total,
    rows,
    offset,
    works,
  };
}
