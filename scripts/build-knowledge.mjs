/**
 * Builds the assistant's knowledge base: api/_lib/knowledge.mjs.
 *
 * Sources (see knowledge/README.md):
 *   site     src/data via src/lib/knowledgeDocs.js (projects, experience, skills…)
 *   cv       knowledge/sources/cv.md
 *   linkedin knowledge/sources/linkedin.md (from scripts/import-linkedin.mjs, optional)
 *   github   knowledge/sources/github.json (from scripts/ingest-github.mjs)
 *
 * Each source is split into small chunks. With GEMINI_API_KEY set, every
 * chunk also gets an embedding (Gemini, gemini-embedding-001, 768 dims); vectors whose text hasn't changed are reused
 * from the previous build, so a rebuild only pays for what changed.
 * Without a key the base still works with keyword search alone.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { embed, embeddingModel, embeddingsConfigured, EMBEDDING_DIMS } from '../api/_lib/llm.js';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('api/_lib/knowledge.mjs', ROOT);
const MAX_CHARS = 900;

// ---------- load sources ----------

async function siteDocs() {
  const tmp = join(tmpdir(), `knowledge-docs-${process.pid}.mjs`);
  await build({
    entryPoints: [new URL('src/lib/knowledgeDocs.js', ROOT).pathname],
    outfile: tmp,
    bundle: true,
    format: 'esm',
    platform: 'node',
    loader: { '.json': 'json' },
    logLevel: 'error',
  });
  try {
    const { siteDocuments } = await import(pathToFileURL(tmp).href);
    return siteDocuments();
  } finally {
    rmSync(tmp, { force: true });
  }
}

const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);

/** Split a markdown file into one document per "##"/"###" section. */
function markdownDocs(source, file, { label, url }) {
  if (!existsSync(file)) return [];
  const md = readFileSync(file, 'utf8').replace(/^---[\s\S]*?---\n/, '');
  const docs = [];
  let h2 = '';
  let title = label;
  let buf = [];
  const flush = () => {
    const text = buf.join('\n').trim();
    if (text) docs.push({ source, kind: slug(h2 || 'overview'), key: slug(title), title: `${label}: ${title}`, url, text });
    buf = [];
  };
  for (const line of md.split('\n')) {
    const m = line.match(/^(#{1,3})\s+(.*)$/);
    if (m) {
      flush();
      if (m[1] === '#') title = 'Overview';
      if (m[1] === '##') h2 = title = m[2].trim();
      if (m[1] === '###') title = h2 ? `${h2} — ${m[2].trim()}` : m[2].trim();
      continue;
    }
    buf.push(line);
  }
  flush();
  return docs;
}

function githubDocs(file, projects) {
  if (!existsSync(file)) return [];
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  const byRepo = new Map(
    projects.flatMap((p) => [p.githubUrl, p.githubBackendUrl].filter(Boolean).map((u) => [u.toLowerCase().replace(/\/$/, ''), p])),
  );
  const docs = snap.repos.map((r) => {
    const project = byRepo.get(r.url.toLowerCase());
    return {
      source: 'github',
      kind: 'repo',
      key: slug(r.name),
      title: `GitHub repo: ${r.name}`,
      url: r.url,
      text: [
        `Public repository ${r.url}${r.description ? ` — ${r.description}` : ''}.`,
        r.language ? `Main language: ${r.language}.` : '',
        r.topics?.length ? `Topics: ${r.topics.join(', ')}.` : '',
        r.homepage ? `Live demo: ${r.homepage}` : '',
        project ? `This is the code for the portfolio project "${project.title}" (/works/${project.id}).` : '',
        r.dependencies?.length ? `Libraries used: ${r.dependencies.join(', ')}.` : '',
        `Created ${r.createdAt}, last updated ${r.pushedAt}.`,
        r.readme ? `README:\n${r.readme}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
    };
  });
  docs.unshift({
    source: 'github',
    kind: 'overview',
    key: 'overview',
    title: 'GitHub profile overview',
    url: snap.profile?.url || 'https://github.com/moiezdev',
    text: [
      `GitHub: ${snap.profile?.url || 'github.com/moiezdev'}${snap.profile?.bio ? ` — ${snap.profile.bio}` : ''}.`,
      'Most of his production work (TWLM, ACCIONA, client projects) is in private company repositories; the public repos are side projects, prototypes and learning work.',
      `Public repos: ${snap.repos.map((r) => `${r.name}${r.language ? ` (${r.language})` : ''}`).join(', ')}.`,
    ].join('\n'),
  });
  return docs;
}

// ---------- chunk ----------

function chunk(doc) {
  const lines = doc.text.split('\n').filter((l) => l.trim());
  const pieces = [];
  let cur = [];
  let len = 0;
  for (const line of lines) {
    // very long paragraphs are split on sentences
    const parts = line.length > MAX_CHARS ? line.match(/[^.!?]+[.!?]+\s*|.+$/g) : [line];
    for (const part of parts) {
      if (len + part.length > MAX_CHARS && cur.length) {
        pieces.push(cur.join('\n'));
        // one line of overlap keeps a list's lead-in with its continuation
        cur = cur.length > 1 && cur[cur.length - 1].length < 200 ? [cur[cur.length - 1]] : [];
        len = cur.join('\n').length;
      }
      cur.push(part.trim());
      len += part.length + 1;
    }
  }
  if (cur.length) pieces.push(cur.join('\n'));
  return pieces.map((text, n) => ({
    id: `${doc.source}:${doc.key}${pieces.length > 1 ? `#${n + 1}` : ''}`,
    source: doc.source,
    kind: doc.kind,
    title: doc.title,
    ...(doc.url ? { url: doc.url } : {}),
    text,
  }));
}

// ---------- embed ----------

const hashOf = (model, c) => createHash('sha1').update(`${model}|${EMBEDDING_DIMS}|${c.title}\n${c.text}`).digest('hex').slice(0, 16);

async function previousVectors() {
  if (!existsSync(OUT)) return new Map();
  try {
    const { default: prev } = await import(`${pathToFileURL(OUT.pathname).href}?t=${Date.now()}`);
    return new Map((prev.chunks || []).filter((c) => c.vector && c.hash).map((c) => [c.hash, c.vector]));
  } catch {
    return new Map();
  }
}

async function addEmbeddings(chunks) {
  const model = embeddingModel();
  const prev = await previousVectors();
  for (const c of chunks) {
    c.hash = hashOf(model, c);
    if (prev.has(c.hash)) c.vector = prev.get(c.hash);
  }
  const todo = chunks.filter((c) => !c.vector);
  if (!todo.length) return { model, embedded: 0 };
  if (!embeddingsConfigured()) {
    console.warn(`knowledge: no GEMINI_API_KEY, ${todo.length} chunks without embeddings (keyword search only)`);
    for (const c of chunks) delete c.vector;
    return { model: null, embedded: 0 };
  }
  try {
    for (let i = 0; i < todo.length; i += 50) {
      const batch = todo.slice(i, i + 50);
      const vectors = await embed(
        batch.map((c) => `${c.title}\n${c.text}`),
        { model, task: 'RETRIEVAL_DOCUMENT', timeoutMs: 30000 },
      );
      batch.forEach((c, j) => (c.vector = vectors[j].map((x) => Number(x.toFixed(5)))));
    }
    return { model, embedded: todo.length };
  } catch (err) {
    console.warn(`knowledge: embedding failed (${err.message}); keyword search only`);
    for (const c of chunks) delete c.vector;
    return { model: null, embedded: 0 };
  }
}

// ---------- main ----------

const site = await siteDocs();
const projects = (await import('../src/data/projects/index.json', { with: { type: 'json' } })).default.map(
  (id) => JSON.parse(readFileSync(new URL(`src/data/projects/${id}.json`, ROOT), 'utf8')),
);
const docs = [
  ...site,
  ...markdownDocs('cv', new URL('knowledge/sources/cv.md', ROOT), { label: 'CV', url: '/cv' }),
  ...markdownDocs('site', new URL('knowledge/sources/site.md', ROOT), { label: 'Portfolio', url: '/' }),
  ...markdownDocs('linkedin', new URL('knowledge/sources/linkedin.md', ROOT), { label: 'LinkedIn', url: 'https://www.linkedin.com/in/moiezdev/' }),
  ...githubDocs(new URL('knowledge/sources/github.json', ROOT), projects.filter((p) => p.repoPublic === true)),
];

const chunks = docs.flatMap(chunk);
const ids = new Set();
for (const c of chunks) {
  while (ids.has(c.id)) c.id += '*';
  ids.add(c.id);
}

const { model, embedded } = await addEmbeddings(chunks);
const sources = Object.fromEntries(['site', 'cv', 'linkedin', 'github'].map((s) => [s, chunks.filter((c) => c.source === s).length]));
const kb = { builtAt: new Date().toISOString(), embeddingModel: model, dims: model ? EMBEDDING_DIMS : 0, sources, chunks };

writeFileSync(
  OUT,
  `// GENERATED by scripts/build-knowledge.mjs — do not edit by hand.\n// Edit src/data or knowledge/sources, then run: npm run knowledge\nexport default ${JSON.stringify(kb)};\n`,
);
console.log(
  `knowledge → api/_lib/knowledge.mjs: ${chunks.length} chunks ${JSON.stringify(sources)}, ` +
    (model ? `embeddings ${model} (${embedded} new)` : 'keyword search only'),
);
