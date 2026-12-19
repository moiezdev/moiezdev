/**
 * Converts a LinkedIn data export into knowledge/sources/linkedin.md.
 *
 *   1. LinkedIn → Settings → Data privacy → Get a copy of your data
 *      (Profile, Positions, Skills, Education, Recommendations, Certifications, Projects).
 *   2. Unzip it, then run:  node scripts/import-linkedin.mjs ~/Downloads/Basic_LinkedInDataExport_12-19-2026
 *   3. Read the generated file, delete anything you don't want public, commit it.
 *
 * Only public-profile sections are read; messages, connections, invitations
 * and ads data in the export are never opened.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir || !existsSync(dir)) {
  console.error('Usage: node scripts/import-linkedin.mjs <unzipped LinkedIn export folder>');
  process.exit(1);
}

/** RFC 4180-ish CSV parser (quoted fields, "" escapes, newlines inside quotes). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

/** Rows of a CSV in the export as objects; skips LinkedIn's "Notes:" preamble. */
function table(name, mustHave) {
  const file = join(dir, name);
  if (!existsSync(file)) return [];
  const rows = parseCsv(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const h = rows.findIndex((r) => r.includes(mustHave));
  if (h < 0) return [];
  const header = rows[h].map((s) => s.trim());
  return rows.slice(h + 1).map((r) => Object.fromEntries(header.map((k, i) => [k, (r[i] || '').trim()])));
}

const out = ['---', `source: LinkedIn data export, imported ${new Date().toISOString().slice(0, 10)}`, '---', ''];
const section = (title, lines) => {
  const body = lines.filter(Boolean);
  if (body.length) out.push(`## ${title}`, '', ...body, '');
};
const period = (a, b) => [a, b || 'Present'].filter(Boolean).join(' – ');

const [profile] = table('Profile.csv', 'First Name');
if (profile) {
  out.push(`# ${profile['First Name']} ${profile['Last Name']}`, '', profile.Headline || '', '');
  section('About', [profile.Summary, profile['Geo Location'] && `Location: ${profile['Geo Location']}`, profile.Industry && `Industry: ${profile.Industry}`]);
}

const positions = table('Positions.csv', 'Company Name');
if (positions.length) {
  out.push('## Experience', '');
  for (const p of positions) {
    out.push(`### ${p.Title} — ${p['Company Name']}${p.Location ? `, ${p.Location}` : ''} (${period(p['Started On'], p['Finished On'])})`, '');
    if (p.Description) out.push(p.Description, '');
  }
}

section(
  'Skills',
  [table('Skills.csv', 'Name').map((s) => s.Name).filter(Boolean).join(', ')],
);

section(
  'Education',
  table('Education.csv', 'School Name').map(
    (e) => `- ${[e['Degree Name'], e['School Name']].filter(Boolean).join(', ')} (${period(e['Start Date'], e['End Date'])})${e.Notes ? `: ${e.Notes}` : ''}`,
  ),
);

section(
  'Certifications',
  table('Certifications.csv', 'Name').map((c) => `- ${c.Name}${c.Authority ? `, ${c.Authority}` : ''}${c['Started On'] ? ` (${c['Started On']})` : ''}`),
);

const projects = table('Projects.csv', 'Title');
if (projects.length) {
  out.push('## Projects', '');
  for (const p of projects) out.push(`### ${p.Title} (${period(p['Started On'], p['Finished On'])})`, '', p.Description || '', p.Url ? `Link: ${p.Url}` : '', '');
}

section(
  'Honors and awards',
  table('Honors.csv', 'Title').map((h) => `- ${h.Title}${h['Issued On'] ? ` (${h['Issued On']})` : ''}${h.Description ? `: ${h.Description}` : ''}`),
);

section(
  'Languages',
  table('Languages.csv', 'Name').map((l) => `- ${l.Name}${l.Proficiency ? ` (${l.Proficiency})` : ''}`),
);

const recs = table('Recommendations_Received.csv', 'Text').filter((r) => !r.Status || /visible/i.test(r.Status));
if (recs.length) {
  out.push('## Recommendations', '');
  for (const r of recs) {
    out.push(`### From ${r['First Name']} ${r['Last Name']}${r['Job Title'] ? `, ${r['Job Title']}` : ''}${r.Company ? ` at ${r.Company}` : ''}`, '', r.Text, '');
  }
}

const file = new URL('../knowledge/sources/linkedin.md', import.meta.url);
writeFileSync(file, `${out.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`);
console.log('linkedin → knowledge/sources/linkedin.md — review it before committing');
