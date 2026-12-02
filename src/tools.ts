// Tool registry shared by the stdio and Cloudflare Worker entries.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  getFunderWorks,
  InputError,
  REPO,
  resolveDoi,
  searchFunders,
  searchJournals,
  searchWorks,
} from './core.js';
import type { FetchText } from './types.js';

export const VERSION = '1.0.0';

export const META = {
  alias: 'crossref-doi-scholarly-metadata',
  metaDescription:
    'Live Crossref REST API MCP server for DOI resolution, scholarly literature search, journal metadata, funder registry lookup, and funded works.',
  intro:
    'Live scholarly DOI resolution, bibliographic search, journal metadata, and research funding records read directly from the official Crossref REST API.',
};

export const TOOL_INFO = [
  {
    name: 'resolve_doi',
    blurb: 'Resolve any Digital Object Identifier (DOI) to its full Crossref bibliographic record including authors, ORCIDs, publisher, citation count, license, and funders.',
  },
  {
    name: 'search_works',
    blurb: 'Search over 160 million scholarly articles, books, conference papers, and preprints by keyword, Crossref filter, and sort order.',
  },
  {
    name: 'search_journals',
    blurb: 'Look up academic journals by title or keyword to inspect publisher, ISSNs, subject categories, and total registered DOIs.',
  },
  {
    name: 'search_funders',
    blurb: 'Search the Open Funder Registry via Crossref for research funding agencies, locations, alternate names, and Funder IDs.',
  },
  {
    name: 'get_funder_works',
    blurb: 'Retrieve scholarly publications and grants linked to a specific Crossref Funder Registry ID with optional keyword and date filters.',
  },
];

const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

function ok(data: Record<string, unknown> & { summary: string }) {
  return {
    content: [{ type: 'text' as const, text: `${data.summary}\n\n${JSON.stringify(data, null, 2)}` }],
    structuredContent: data,
  };
}

function fail(e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  return {
    isError: true,
    content: [{ type: 'text' as const, text: `${e instanceof InputError ? 'Error' : 'Upstream Crossref API error'}: ${msg}` }],
  };
}

const wrap = <A>(fn: (a: A) => Promise<Record<string, unknown> & { summary: string }>) => async (a: A) => {
  try {
    return ok(await fn(a));
  } catch (e) {
    return fail(e);
  }
};

export function createServer(fetchText: FetchText): McpServer {
  const server = new McpServer({ name: REPO, version: VERSION });

  server.registerTool(
    'resolve_doi',
    {
      title: 'Resolve DOI to Crossref metadata',
      description:
        'Resolve a bare DOI (e.g. "10.1038/nature12373") or DOI URL to its full Crossref bibliographic record including title, authors, ORCIDs, publisher, journal, publication date, citation count, licenses, funders, and abstract.',
      inputSchema: {
        doi: z.string().min(5).describe('DOI string or https://doi.org/... URL (e.g. "10.1038/nature12373").'),
      },
      annotations: { title: 'Resolve DOI to Crossref metadata', ...RO },
    },
    wrap((a: any) => resolveDoi(fetchText, a))
  );

  server.registerTool(
    'search_works',
    {
      title: 'Search Crossref scholarly works',
      description:
        'Search scholarly articles, proceedings, books, and datasets in Crossref by free-text query with optional Crossref filters (such as type:journal-article,from-pub-date:2024) and sort order.',
      inputSchema: {
        query: z.string().min(2).describe('Search terms, title words, or author names (e.g. "transformer attention").'),
        filter: z
          .string()
          .optional()
          .describe('Optional Crossref filter expression (e.g. "type:journal-article,from-pub-date:2024-01-01").'),
        sort: z
          .enum(['relevance', 'published', 'is-referenced-by-count', 'created', 'updated'])
          .optional()
          .describe('Optional sort field.'),
        order: z.enum(['asc', 'desc']).optional().describe('Optional sort direction ("asc" or "desc").'),
        rows: z.number().int().min(1).max(50).optional().describe('Results to return (1 to 50). Default 10.'),
        offset: z.number().int().min(0).max(10000).optional().describe('Pagination offset (0 to 10000). Default 0.'),
      },
      annotations: { title: 'Search Crossref scholarly works', ...RO },
    },
    wrap((a: any) => searchWorks(fetchText, a))
  );

  server.registerTool(
    'search_journals',
    {
      title: 'Search Crossref journals',
      description:
        'Search academic journals registered in Crossref by title or keyword. Returns journal title, publisher, ISSNs, subject areas, and DOI volume counts.',
      inputSchema: {
        query: z.string().min(2).describe('Journal title or keyword (e.g. "Nature", "Lancet", "IEEE").'),
        rows: z.number().int().min(1).max(50).optional().describe('Results to return (1 to 50). Default 10.'),
        offset: z.number().int().min(0).max(5000).optional().describe('Pagination offset (0 to 5000). Default 0.'),
      },
      annotations: { title: 'Search Crossref journals', ...RO },
    },
    wrap((a: any) => searchJournals(fetchText, a))
  );

  server.registerTool(
    'search_funders',
    {
      title: 'Search Open Funder Registry',
      description:
        'Search research funding bodies in the Crossref Open Funder Registry by agency name or acronym. Returns Funder ID, canonical name, alternate names, location, and URI.',
      inputSchema: {
        query: z.string().min(2).describe('Funding organization name (e.g. "National Science Foundation", "Wellcome Trust").'),
        rows: z.number().int().min(1).max(50).optional().describe('Results to return (1 to 50). Default 10.'),
        offset: z.number().int().min(0).max(5000).optional().describe('Pagination offset (0 to 5000). Default 0.'),
      },
      annotations: { title: 'Search Open Funder Registry', ...RO },
    },
    wrap((a: any) => searchFunders(fetchText, a))
  );

  server.registerTool(
    'get_funder_works',
    {
      title: 'List works funded by a Crossref funder',
      description:
        'Retrieve scholarly works associated with a specific Crossref Funder Registry ID (e.g. "100000001" for National Science Foundation), with optional keyword, filter, and sort parameters.',
      inputSchema: {
        funder_id: z.string().min(4).describe('Numeric Crossref Funder Registry ID or 10.13039 URI (e.g. "100000001").'),
        query: z.string().optional().describe('Optional keyword query to narrow funded works.'),
        filter: z.string().optional().describe('Optional Crossref filter expression (e.g. "from-pub-date:2024").'),
        sort: z
          .enum(['relevance', 'published', 'is-referenced-by-count', 'created', 'updated'])
          .optional()
          .describe('Optional sort field.'),
        rows: z.number().int().min(1).max(50).optional().describe('Results to return (1 to 50). Default 10.'),
        offset: z.number().int().min(0).max(10000).optional().describe('Pagination offset (0 to 10000). Default 0.'),
      },
      annotations: { title: 'List works funded by a Crossref funder', ...RO },
    },
    wrap((a: any) => getFunderWorks(fetchText, a))
  );

  return server;
}
