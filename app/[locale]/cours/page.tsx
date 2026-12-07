import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import CourseModules from '../../../components/CourseModules';
import TabNav from '../../../components/TabNav';
import { getCourses } from '../../../lib/db';
import { SECTIONS, isSection, sectionOf } from '../../../lib/sections';
import ed from '../../../styles/Editorial.module.css';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'courses' });
  return { title: `${t('title')} — Jambo` };
}

export default async function CoursIndex({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ section?: string }> }) {
  const { locale } = await params;
  const { section } = await searchParams;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'courses' });
  const tb = await getTranslations({ locale, namespace: 'blog' });

  const sections = getCourses({ status: 'published' }).map(c => sectionOf(c.tags));
  const count = (k: (typeof SECTIONS)[number]) => sections.filter(s => s === k).length;
  const active = isSection(section) ? section : SECTIONS.find(k => count(k) > 0) ?? SECTIONS[0];
  const tabs = SECTIONS.filter(k => count(k) > 0 || k === active);

  return (
    <>
      <header className={ed.pageHead}>
        <h1 className={ed.pageTitle}>{t('title')}</h1>
        <p className={ed.pageLead}>{t('subtitle')}</p>
      </header>
      <TabNav
        label={tb('tabsLabel')}
        tabs={tabs.map(k => ({ href: `/${locale}/cours?section=${k}`, label: tb(`sections.${k}.name`), count: count(k), active: k === active }))}
      />
      <div className="hud-box">
        <CourseModules locale={locale} section={active} />
      </div>
    </>
  );
}
