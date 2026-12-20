/**
 * Refreshes knowledge/sources/github.json from Moieez's public GitHub repos:
 * name, description, language, homepage, topics, dependencies from
 * package.json, and the README when it says more than a template does.
 *
 *   node scripts/ingest-github.mjs          # fails loudly
 *   node scripts/ingest-github.mjs --soft   # used by `npm run build`: keeps the
 *                                           # committed snapshot if GitHub is unreachable
 *
 * GITHUB_TOKEN is optional (raises the API limit from 60 to 5,000 requests/hour).
 * Repos listed in knowledge/config.json "github.exclude" are skipped (tutorials,
 * other people's sites).
 */
import { readFile, writeFile } from 'node:fs/promises';

const SOFT = process.argv.includes('--soft');
const OUT = new URL('../knowledge/sources/github.json', import.meta.url);
const config = JSON.parse(await readFile(new URL('../knowledge/config.json', import.meta.url), 'utf8')).github;
const exclude = new Set((config.exclude || []).map((s) => s.toLowerCase()));
const skipReadme = new Set((config.skipReadme || []).map((s) => s.toLowerCase()));

const ghHeaders = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'portfolio-knowledge-ingest',
  ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
};

// READMEs that are still the scaffold's text say nothing about the work
const BOILERPLATE = [
  /To make it easy for you to get started with GitLab/i,
  /This template (should help|provides a minimal setup)/i,
  /Nuxt (3 )?Minimal Starter/i,
  /Getting Started with Create React App/i,
  /You can create the following extra directories/i, // Nuxt 2 scaffold
  /^#\s*[\w.-]+\s*$/, // a bare title
];

async function getJson(url) {
  const r = await fetch(url, { headers: ghHeaders, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}

async function getRaw(repo, branch, file) {
  const r = await fetch(`https://raw.githubusercontent.com/${config.user}/${repo}/${branch}/${file}`, {
    signal: AbortSignal.timeout(8000),
  });
  return r.ok ? r.text() : null;
}

function cleanReadme(md) {
  if (!md) return '';
  const text = md
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[[^\]]*]\([^)]*\)/g, '') // images
    .replace(/```[\s\S]*?```/g, '') // code blocks: install steps, not facts
    .replace(/\[([^\]]+)]\([^)]*\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (BOILERPLATE.some((re) => re.test(text))) return '';
  return text.slice(0, config.readmeMaxChars || 1500);
}

async function repoFacts(repo) {
  const branch = repo.default_branch || 'main';
  const [readme, pkg] = await Promise.all([
    getRaw(repo.name, branch, 'README.md').catch(() => null),
    getRaw(repo.name, branch, 'package.json').catch(() => null),
  ]);
  let dependencies = [];
  try {
    const p = JSON.parse(pkg || '{}');
    dependencies = Object.keys({ ...p.dependencies, ...p.devDependencies })
      .filter((d) => !d.startsWith('@types/') && !/eslint|prettier/.test(d))
      .slice(0, 25);
  } catch {
    /* not a JS repo */
  }
  return {
    name: repo.name,
    url: repo.html_url,
    description: repo.description || '',
    language: repo.language || '',
    topics: repo.topics || [],
    homepage: repo.homepage || '',
    stars: repo.stargazers_count || 0,
    createdAt: repo.created_at?.slice(0, 10),
    pushedAt: repo.pushed_at?.slice(0, 10),
    dependencies,
    readme: skipReadme.has(repo.name.toLowerCase()) ? '' : cleanReadme(readme),
  };
}

try {
  const [profile, repos] = await Promise.all([
    getJson(`https://api.github.com/users/${config.user}`),
    getJson(`https://api.github.com/users/${config.user}/repos?per_page=100&sort=pushed&type=owner`),
  ]);
  const kept = repos.filter((r) => !r.fork && !r.private && !r.archived && !exclude.has(r.name.toLowerCase()));
  const facts = await Promise.all(kept.map(repoFacts));
  const snapshot = {
    fetchedAt: new Date().toISOString(),
    profile: {
      login: profile.login,
      name: profile.name,
      bio: profile.bio,
      url: profile.html_url,
      publicRepos: profile.public_repos,
      followers: profile.followers,
      since: profile.created_at?.slice(0, 10),
    },
    repos: facts,
  };
  await writeFile(OUT, `${JSON.stringify(snapshot, null, 2)}\n`);
  console.log(`github → knowledge/sources/github.json (${facts.length} repos)`);
} catch (err) {
  if (!SOFT) throw err;
  console.warn(`github ingest skipped, keeping the committed snapshot: ${err.message}`);
}
