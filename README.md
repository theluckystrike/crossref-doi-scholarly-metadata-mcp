# crossref-doi-scholarly-metadata-mcp

Live DOI resolution, scholarly literature search, academic journal metadata, and research funder lookups from the official Crossref REST API over Model Context Protocol (MCP). R&D teams, legal patent researchers, publishers, and academic analysts can query over 160 million registered works with zero API keys and zero sign-up. It works right out of the box.

## Hosted endpoint

Point any Streamable HTTP MCP client at the free hosted Cloudflare Worker endpoint.

```text
https://crossref-doi-scholarly-metadata-mcp.lipmichal.workers.dev/mcp
```

## Available tools

| Tool | Purpose |
| --- | --- |
| `resolve_doi` | Resolve a bare DOI or DOI URL to its full Crossref bibliographic record including authors, ORCIDs, citations, licenses, and funders |
| `search_works` | Search scholarly articles, conference papers, books, and preprints by keyword, Crossref filter, and sort order |
| `search_journals` | Look up academic journals by title or keyword to inspect publisher, ISSNs, subjects, and registered DOI counts |
| `search_funders` | Search the Open Funder Registry for research funding agencies, alternate names, locations, and Funder IDs |
| `get_funder_works` | List scholarly publications tied to a specific Crossref Funder Registry ID with optional keyword and date filters |

## Client configuration

Add the remote URL to Claude Desktop, Cursor, or VS Code MCP settings.

```json
{
  "mcpServers": {
    "crossref-doi-scholarly-metadata": {
      "url": "https://crossref-doi-scholarly-metadata-mcp.lipmichal.workers.dev/mcp"
    }
  }
}
```

## Run locally over stdio

You can also run the server locally on Node 20 or newer over stdio.

```bash
npm install
npm run build
npm start
```

## Compliance and reliability

Every upstream call to `api.crossref.org` sends Crossref's polite-pool `User-Agent` header (`mcpstamp-crossref/1.0 (mailto:hello@mcpstamp.com)`). Cloudflare edge caching applies only to HTTP 2xx responses, so upstream errors don't stick in cache. All five tools declare read-only, non-destructive, idempotent, open-world annotations, and the Worker negotiates protocol version `2026-07-28` cleanly to `2025-11-25`.

## More MCP Servers and Readiness Check

This server belongs to the public MCP directory maintained by MCPStamp and Zovo.

- [Free live-data MCP directory](https://www.mcpstamp.com/free-servers/) with hosted keyless endpoints and client setup guides.
- [Free MCP readiness checker](https://www.mcpstamp.com/check/) to score any MCP server for Claude, ChatGPT, and registry submission.
- [MCP Readiness Audit ($490)](https://www.mcpstamp.com/services/#audit) for teams shipping a production server who want a hands-on security, schema, and store review.
- [Zovo Pro MCP Bundle ($39 one-time)](https://mcp.zovo.one/buy/bundle?src=gh.crossref-doi-scholarly-metadata-mcp) with hosted commercial servers and priority endpoints.
