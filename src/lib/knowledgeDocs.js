/**
 * Turns the site's own data (src/data) into plain-text documents for the
 * assistant's knowledge base. scripts/build-knowledge.mjs bundles this file,
 * chunks the documents and indexes them together with the CV, LinkedIn and
 * GitHub sources (see knowledge/README.md).
 *
 * Only published facts go in: keys starting with "_" and any "TODO" text are skipped.
 */
import { about, chatbot, contacts, education, events, experience, allProjects, skills } from '../data';
import techNotes from '../data/techNotes.json';
import { getExperienceYears } from '../utils/experience';

const usable = (s) => typeof s === 'string' && s.trim() && !/TODO/i.test(s);

/** Every publishable string inside a value, depth first, keys starting with "_" skipped. */
function strings(value, out = []) {
  if (usable(value)) out.push(value.trim());
  else if (Array.isArray(value)) value.forEach((v) => strings(v, out));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('_') || k === 'ar') continue;
      strings(v, out);
    }
  }
  return out;
}

const bullets = (items) => strings(items).map((s) => `- ${s}`).join('\n');

function projectDoc(p) {
  const cs = p.caseStudy || {};
  const parts = [
    `${p.title}: ${p.subtitle || ''}${p.period ? ` (${p.period})` : ''}.`,
    p.teamSize && usable(String(p.teamSize)) ? `Team size: ${p.teamSize}.` : '',
    p.technologies?.length ? `Tech stack: ${p.technologies.join(', ')}.` : '',
    p.metrics?.length ? `Results: ${p.metrics.map((m) => `${m.value} ${m.label}`).join('; ')}.` : '',
    p.projectUrl ? `Live: ${p.projectUrl}` : '',
    p.githubUrl ? `Code: ${p.githubUrl}` : '',
    cs.summary && usable(cs.summary) ? `Summary: ${cs.summary}` : '',
    cs.problem ? `Problem:\n${bullets(cs.problem)}` : '',
    cs.role ? `His role:\n${bullets(cs.role)}` : '',
    cs.architecture ? `Architecture:\n${bullets(cs.architecture)}` : '',
    cs.results ? `Results:\n${bullets(cs.results)}` : '',
    `Details:\n${bullets(p.description)}`,
  ];
  return {
    source: 'site',
    kind: 'project',
    key: p.id,
    title: `Project: ${p.title}`,
    url: `/works/${p.id}`,
    text: parts.filter(Boolean).join('\n'),
  };
}

function experienceDoc(job) {
  return {
    source: 'site',
    kind: 'experience',
    key: job.id,
    title: `Experience: ${job.title} at ${job.company}`,
    url: '/experience',
    text: [
      `${job.title} at ${job.company}, ${job.location} (${job.period})${job.current ? ', current role' : ''}.`,
      usable(job.summary) ? job.summary : '',
      job.stack?.length ? `Stack: ${job.stack.join(', ')}.` : '',
      job.relatedProjects?.length ? `Related projects: ${job.relatedProjects.map((id) => `/works/${id}`).join(', ')}.` : '',
      bullets(job.highlights),
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

/** @returns {{ source: string, kind: string, key: string, title: string, url?: string, text: string }[]} */
export function siteDocuments() {
  const profile = chatbot.profile || {};
  const years = getExperienceYears(profile.careerStart ? new Date(profile.careerStart) : undefined);
  const docs = [];

  docs.push({
    source: 'site',
    kind: 'profile',
    key: 'profile',
    title: 'Profile and summary',
    url: '/about',
    text: [
      `${profile.name} (also written ${(profile.alsoKnownAs || []).join(', ')}). ${profile.headline}.`,
      `Based in ${profile.location}. ${years}+ years of professional experience (since ${profile.careerStart?.slice(0, 4)}).`,
      `Work authorization: ${profile.iqama}.`,
      profile.identity,
      ...strings(about.description),
    ].join('\n'),
  });

  const aud = chatbot.audiences || {};
  if (aud.recruiters) {
    docs.push({
      source: 'site',
      kind: 'hiring',
      key: 'recruiters',
      title: 'For recruiters: fit, impact and next steps',
      url: '/cv',
      text: [`Looking for: ${aud.recruiters.lookingFor}`, bullets(aud.recruiters.pitch), `Next steps: ${aud.recruiters.nextSteps}`].join('\n'),
    });
  }
  if (aud.clients) {
    docs.push({
      source: 'site',
      kind: 'services',
      key: 'clients',
      title: 'For clients: what he builds and how to start',
      url: '/contact',
      text: [
        `Open to: ${aud.clients.openTo}`,
        `Can build:\n${bullets(aud.clients.canBuild)}`,
        `How he works:\n${bullets(aud.clients.howHeWorks)}`,
        `To start: ${aud.clients.toStart}`,
      ].join('\n'),
    });
  }

  for (const job of experience) docs.push(experienceDoc(job));
  for (const p of allProjects) docs.push(projectDoc(p));

  docs.push({
    source: 'site',
    kind: 'skills',
    key: 'skills',
    title: 'Skills by category',
    url: '/about',
    text: skills.map((c) => `${c.category}: ${c.items.join(', ')}.`).join('\n'),
  });

  const notes = Object.entries(techNotes.notes || {})
    .filter(([, n]) => usable(n?.en))
    .map(([tech, n]) => `- ${tech}: ${n.en}`);
  if (notes.length) {
    docs.push({ source: 'site', kind: 'skills', key: 'tech-notes', title: 'Where each technology was used', url: '/about', text: notes.join('\n') });
  }

  docs.push({
    source: 'site',
    kind: 'education',
    key: 'education',
    title: 'Education and languages',
    url: '/about',
    text: `${education.degree}, ${education.school} (${education.period}). Languages: ${(education.languages || []).join(', ')}.`,
  });

  for (const e of events || []) {
    docs.push({
      source: 'site',
      kind: 'event',
      key: e.id,
      title: `Event: ${e.name}`,
      url: '/about',
      text: [`${e.name}, ${e.place?.en}.`, e.summary?.en, ...(e.photos || []).map((p) => p.caption?.en).filter(Boolean)].join('\n'),
    });
  }

  docs.push({
    source: 'site',
    kind: 'contact',
    key: 'contact',
    title: 'Contact details',
    url: '/contact',
    text: contacts.map((c) => `${c.platform}: ${c.handle}`).join('\n'),
  });

  return docs;
}
