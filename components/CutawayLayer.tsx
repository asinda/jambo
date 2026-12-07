import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { sectionOf, type Section } from '../lib/sections';
import styles from '../styles/Editorial.module.css';

/** Les couches de « la production vue en coupe », de la plus proche de l'utilisateur à la plus proche du code livré. */
const LAYERS: Section[] = ['ai', 'observabilite', 'infra', 'conteneurisation', 'devops'];

/** Situe un article dans la coupe : la même pile sur tous les articles, la couche traitée est mise en évidence. */
export default async function CutawayLayer({ tags, locale }: { tags: string[]; locale: string }) {
  const t = await getTranslations({ locale, namespace: 'blog' });
  const current = sectionOf(tags);
  return (
    <aside className={styles.cutaway} aria-label={t('cutaway.title')}>
      <p className={styles.cutawayTitle}>{t('cutaway.title')}</p>
      <ol className={styles.cutawayStack}>
        {LAYERS.map(l => (
          <li key={l} data-active={l === current ? 'true' : undefined}>
            <Link href={`/${locale}/blog?section=${l}`} aria-current={l === current ? 'true' : undefined}>{t(`sections.${l}.name`)}</Link>
          </li>
        ))}
      </ol>
      <p className={styles.cutawayNote}>{t('cutaway.here', { layer: t(`sections.${current}.name`) })}</p>
    </aside>
  );
}
