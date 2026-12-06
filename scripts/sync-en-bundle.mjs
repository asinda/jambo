// Fusionne posts/en/*.md dans data/translations-bundle.json (source EN lue en priorité par lib/translations.ts).
// Usage : node scripts/sync-en-bundle.mjs
import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';

const dir = path.join(process.cwd(), 'posts', 'en');
const bundlePath = path.join(process.cwd(), 'data', 'translations-bundle.json');
const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
let n = 0;
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.md'))) {
  const { data, content } = matter(fs.readFileSync(path.join(dir, f), 'utf8'));
  bundle[f.replace(/\.md$/, '')] = { titleEn: data.title || '', excerptEn: data.excerpt || '', contentEn: content.trim(), translatedAt: String(data.translatedAt || new Date().toISOString()) };
  n++;
}
fs.writeFileSync(bundlePath, JSON.stringify(bundle, null, 2) + '\n');
console.log(`${n} traduction(s) synchronisée(s)`);
