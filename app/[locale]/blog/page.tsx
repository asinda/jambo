import type { Metadata } from 'next';
import Link from 'next/link';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { getLocalizedPosts } from '../../../lib/localized-posts';
import { SITE_NAME } from '../../../lib/site';
import { kindOf } from '../../../lib/severity';
import { SECTIONS, isSection, sectionOf, inSection, type Section } from '../../../lib/sections';
import DevopsLoop from '../../../components/DevopsLoop';
import TopicExplorer, { type ExplorerPost } from '../../../components/TopicExplorer';
import ed from '../../../styles/Editorial.module.css';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'blog' });
  return { title: `${t('title')} — ${SITE_NAME}` };
}

export default async function BlogIndex({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ topic?: string; section?: string }> }) {
  const { locale } = await params;
  const { topic, section } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'blog' });

  const all: (ExplorerPost & { section: Section })[] = getLocalizedPosts(locale).map(p => ({
    slug: p.slug, title: p.title, excerpt: p.excerpt, tags: p.tags,
    dateLabel: p.date.slice(0, 10), kind: kindOf(p.tags), readTime: p.readTime, level: p.level, section: sectionOf(p.tags),
  }));
  const count = (k: Section) => all.filter(p => inSection(p.tags, k)).length;
  // Onglet actif : celui demandé, sinon le premier qui contient le sujet visé, sinon le premier non vide.
  const requested = isSection(section) ? section : undefined;
  const fallback = SECTIONS.find(k => topic && all.some(p => inSection(p.tags, k) && p.tags.includes(topic))) ?? SECTIONS.find(k => count(k) > 0) ?? SECTIONS[0];
  const active = requested ?? fallback;
  const posts = all.filter(p => inSection(p.tags, active));
  const tabs = SECTIONS.filter(k => count(k) > 0 || k === active);

  return (
    <>
      <header className={ed.pageHead}>
        <h1 className={ed.pageTitle}>{t('title')}</h1>
        <p className={ed.pageLead}>{t('subtitle')}</p>
      </header>
      <nav className={ed.docTabs} aria-label={t('tabsLabel')}>
        {tabs.map(k => (
          <Link key={k} href={`/${locale}/blog?section=${k}`} className={ed.docTab} aria-current={k === active ? 'page' : undefined}>
            {t(`sections.${k}.name`)} <span className={ed.docTabN}>{count(k)}</span>
          </Link>
        ))}
      </nav>
      <p className={ed.docDesc}>{t(`sections.${active}.desc`)}</p>
      {active === 'devops' && <DevopsLoop locale={locale} counts={{ devops: count('devops'), conteneurisation: count('conteneurisation'), infra: count('infra'), observabilite: count('observabilite') }} />}
      <TopicExplorer key={active} posts={posts} locale={locale} limit={8} compact initialTopic={topic} />
    </>
  );
}
