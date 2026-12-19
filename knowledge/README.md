# Assistant knowledge base

The chat assistant on moiez.dev answers from a small RAG knowledge base built
from four sources. Nothing here is fetched while a visitor chats; everything is
indexed at build time into `api/_lib/knowledge.mjs` (generated, committed).

| Source   | File                              | How to update |
|----------|-----------------------------------|---------------|
| Site     | `src/data/**` (projects, experience, skills, about…) | Edit the JSON as usual. Read by `src/lib/knowledgeDocs.js`. |
| CV       | `knowledge/sources/cv.md`         | Paste the master CV text in, keep the `##`/`###` headings. |
| LinkedIn | `knowledge/sources/linkedin.md`   | `npm run knowledge:linkedin -- <unzipped export folder>`, then review. |
| GitHub   | `knowledge/sources/github.json`   | `npm run knowledge:github` (also runs, non-fatally, on every build). |

Then rebuild the index:

```bash
node --env-file=.env scripts/build-knowledge.mjs   # with embeddings
npm run knowledge                                  # keyword-only if no key in the shell
```

`knowledge/config.json` lists GitHub repos to leave out (tutorials, other
people's sites) and repos whose README is out of date.

## How answering works

1. **Profile**: a compact fact sheet (identity, availability, contact, project
   index, the page the visitor is on) goes into every prompt.
2. **Retrieve**: the question is matched against all chunks with BM25 keyword
   search, plus cosine similarity on embeddings when the index has them, fused
   with Reciprocal Rank Fusion. Site data and the CV are weighted above
   LinkedIn and GitHub.
3. **Agent**: the model can call `search_knowledge` (rephrase, one source,
   each requirement of a pasted job description) and `get_project`, up to three
   rounds, then answers and lists the chunk ids it used. The chat shows those as
   "From" chips under the reply.

Embeddings use OpenRouter's `/embeddings` endpoint with the same
`OPENROUTER_API_KEY` (default `openai/text-embedding-3-small`, cut to 512
dimensions). Only chunks whose text changed are re-embedded. Without a key the
assistant still works on keyword search.

The corpus is ~100 chunks, so it lives in memory inside the function: no vector
database to host, pay for or keep in sync. Move to one (pgvector, Upstash
Vector) only if the corpus grows into the thousands.

`GET /api/chat` reports whether the key is set and what the index holds.
