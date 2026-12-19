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
node --env-file=.env scripts/build-knowledge.mjs   # with embeddings (needs GEMINI_API_KEY)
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

Embeddings use Google Gemini (`gemini-embedding-001`, 768 dimensions,
`GEMINI_API_KEY`). Only chunks whose text changed are re-embedded. Without a
key the assistant still works on keyword search.

## Privacy

- Chat runs on Groq first (keeps no request data by default; turn on Zero Data
  Retention in its console), Gemini only as fallback. Order is
  `AI_CHAT_MODELS` in `api/_lib/llm.js`.
- Visitors' emails, phone numbers and profile links are replaced with
  placeholders before any model call (`api/_lib/redact.js`). `save_lead`
  restores them only for the Telegram lead alert.
- The visitor's own words are searched with keywords only. Only the short
  search queries the model writes are embedded.
- No IP or visitor id is sent to any AI provider.

The corpus is ~100 chunks, so it lives in memory inside the function: no vector
database to host, pay for or keep in sync. Move to one (pgvector, Upstash
Vector) only if the corpus grows into the thousands.

`GET /api/chat` reports whether the key is set and what the index holds.
