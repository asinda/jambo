import type { Metadata } from 'next';
import Link from 'next/link';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { getLocalizedPosts } from '../../../lib/localized-posts';
import { getStories } from '../../../lib/stories';
import { SITE_NAME } from '../../../lib/site';
import LibraryClient from '../../../components/LibraryClient';
import TabNav from '../../../components/TabNav';
import type { CardPost } from '../../../components/PostCard';
import styles from '../../../styles/Editorial.module.css';

const TABS = ['histoires', 'a-lire', 'historique'] as const;
type Tab = (typeof TABS)[number];

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'library' });
  return { title: `${t('title')} — ${SITE_NAME}`, robots: { index: false } };
}

export default async function Library({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ tab?: string }> }) {
  const { locale } = await params;
  const { tab } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'library' });
  const active: Tab = TABS.find(k => k === tab) ?? 'histoires';
  const stories = getStories(locale);
  const label: Record<Tab, string> = { histoires: t('tabStories'), 'a-lire': t('tabSaved'), historique: t('tabHistory') };

  const posts: CardPost[] = active === 'histoires' ? [] : getLocalizedPosts(locale).map(p => ({
    slug: p.slug, title: p.title, excerpt: p.excerpt, tags: p.tags,
    dateLabel: p.date.slice(0, 10), readTime: p.readTime, level: p.level,
  }));

  return (
    <>
      <header className={styles.pageHead}>
        <h1 className={styles.pageTitle}>{t('title')}</h1>
        <p className={styles.pageLead}>{active === 'histoires' ? t('storiesLead') : t('lead')}</p>
      </header>
      <TabNav
        label={t('tabsLabel')}
        tabs={TABS.map(k => ({ href: `/${locale}/bibliotheque?tab=${k}`, label: label[k], count: k === 'histoires' ? stories.length : undefined, active: k === active }))}
      />
      {active === 'histoires' ? (
        <ul className={styles.storyGrid}>
          {stories.map(s => (
            <li key={s.slug}>
              <Link href={`/${locale}/bibliotheque/histoires/${s.slug}`} className={styles.storyCard}>
                <span className={styles.storyTheme}>{t(`themes.${s.theme}`)}</span>
                <span className={styles.storyName}>{s.name}</span>
                <span className={styles.storyYears}>{s.years}</span>
                <span className={styles.storyRole}>{s.role}</span>
                <span className={styles.storyGo}>{t('storyRead')} · {s.readTime} {t('storyMeta')}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <LibraryClient posts={posts} locale={locale} view={active === 'a-lire' ? 'saved' : 'history'} />
      )}
    </>
  );
}
