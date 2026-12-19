/**
 * Tokenising for keyword search (BM25). Shared by the build script and the
 * runtime retriever so both see the same terms.
 */
const STOP = new Set(
  `a an and are as at be been but by can could did do does for from had has have he her his how i if in into is it its
  me my of on or our she so than that the their them then there these they this to was we were what when where which
  who why will with would you your about any also just more most some such very tell show give does did him moieez moiez
  moiz moizdev know work worked working`.split(/\s+/),
);

// common spellings that should match the same term
const ALIASES = {
  js: 'javascript',
  ts: 'typescript',
  nodejs: 'node',
  nextjs: 'next',
  nuxtjs: 'nuxt',
  vuejs: 'vue',
  reactjs: 'react',
  nestjs: 'nest',
  postgres: 'postgresql',
  pg: 'postgresql',
  k8s: 'kubernetes',
  llms: 'llm',
  genai: 'ai',
  ml: 'ai',
  aws: 'aws',
  dotnet: 'net',
  'c#': 'csharp',
  csharp: 'csharp',
  ecommerce: 'commerce',
  cicd: 'ci',
};

function stem(t) {
  if (/[\u0600-\u06FF]/.test(t)) return t.replace(/^(وال|بال|كال|فال|لل|ال)/, '');
  if (t.length > 5 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith('ies')) return `${t.slice(0, -3)}y`;
  if (t.length > 4 && t.endsWith('ed')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return t.slice(0, -1);
  return t;
}

/** @param {string} text @returns {string[]} */
export function tokenize(text = '') {
  const out = [];
  const raw = String(text)
    .toLowerCase()
    .replace(/c#/g, ' csharp ')
    .replace(/\.(js|ts)\b/g, 'js')
    .replace(/[\u064B-\u065F\u0670]/g, '') // Arabic diacritics
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ') // \p{M} keeps Hindi (Devanagari) vowel signs inside words
    .split(' ');
  for (let t of raw) {
    if (!t || t.length < 2 || STOP.has(t)) continue;
    t = ALIASES[t] || t;
    out.push(stem(t));
  }
  return out;
}
