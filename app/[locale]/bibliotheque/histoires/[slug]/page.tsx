import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { getStory } from '../../../../../lib/stories';
import { applyCallouts } from '../../../../../lib/callouts';
import { SITE_NAME } from '../../../../../lib/site';
import post from '../../../../../styles/Post.module.css';
import ed from '../../../../../styles/Editorial.module.css';

export async function generateMetadata({ params }: { params: Promise<{ locale: string; slug: string }> }): Promise<Metadata> {
  const { locale, slug } = await params;
  const s = await getStory(locale, slug);
  return s ? { title: `${s.title} — ${SITE_NAME}`, description: s.excerpt } : {};
}

export default async function StoryPage({ params }: { params: Promise<{ locale: string; slug: string }> }) {
  const { locale, slug } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'library' });
  const tTools = await getTranslations({ locale, namespace: 'tools' });
  const s = await getStory(locale, slug);
  if (!s) notFound();

  const html = applyCallouts(s.contentHtml, {
    note: tTools('callout.note'), tip: tTools('callout.tip'), warning: tTools('callout.warning'), important: tTools('callout.important'),
  });

  return (
    <article>
      <nav className={post.backLink}><Link href={`/${locale}/bibliotheque?tab=histoires`}>{t('storyBack')}</Link></nav>
      <header className={post.header}>
        <div className={post.meta}>
          <span className={post.date}>{t(`themes.${s.theme}`)}</span>
          <span className={post.separator}>·</span>
          <span className={post.readTime}>{s.years}</span>
          <span className={post.separator}>·</span>
          <span className={post.readTime}>{s.readTime} {t('storyMeta')}</span>
        </div>
        <h1 className={post.title}>{s.title}</h1>
        <p className={post.excerpt}>{s.excerpt}</p>
        <p className={ed.storyRoleLine}>{s.name} — {s.role}</p>
      </header>
      <div className={post.content} dangerouslySetInnerHTML={{ __html: html }} />
    </article>
  );
}
