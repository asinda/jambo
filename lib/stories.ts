import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import { renderMarkdown } from './posts';

/** Histoires de l'informatique (stories/<locale>/<slug>.md) : portraits d'inventrices et de pionnières. */
export interface StoryMeta {
  slug: string;
  title: string;
  name: string;
  years: string;
  role: string;
  theme: string;
  excerpt: string;
  readTime: number;
}

const root = path.join(process.cwd(), 'stories');
const SAFE = /^[a-z0-9-]+$/;

function read(locale: string, slug: string): { meta: StoryMeta; content: string } | null {
  if (!SAFE.test(slug)) return null;
  for (const l of [locale, 'fr']) {
    const file = path.join(root, l, `${slug}.md`);
    if (!fs.existsSync(file)) continue;
    const { data, content } = matter(fs.readFileSync(file, 'utf8'));
    const words = content.split(/\s+/).filter(Boolean).length;
    return {
      content: content.trim(),
      meta: {
        slug, title: String(data.title ?? slug), name: String(data.name ?? ''), years: String(data.years ?? ''),
        role: String(data.role ?? ''), theme: String(data.theme ?? 'origines'), excerpt: String(data.excerpt ?? ''),
        readTime: Math.max(1, Math.round(words / 200)),
      },
    };
  }
  return null;
}

const startYear = (years: string) => Number(years.match(/\d{4}/)?.[0] ?? 9999);

/** Chronologique : de la plus ancienne à la plus récente. */
export function getStories(locale: string): StoryMeta[] {
  const dir = path.join(root, 'fr');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter(f => f.endsWith('.md'))
    .map(f => read(locale, f.replace(/\.md$/, ''))?.meta)
    .filter((m): m is StoryMeta => !!m)
    .sort((a, b) => startYear(a.years) - startYear(b.years));
}

export async function getStory(locale: string, slug: string): Promise<(StoryMeta & { contentHtml: string }) | null> {
  const s = read(locale, slug);
  if (!s) return null;
  const { contentHtml } = await renderMarkdown(s.content);
  return { ...s.meta, contentHtml };
}
