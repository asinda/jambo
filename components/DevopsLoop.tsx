import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import type { Section } from '../lib/sections';
import styles from '../styles/Editorial.module.css';

/** Étape → section qui la couvre. Les étapes « devops » sont traitées par les articles de cet onglet. */
const STAGES: { id: string; section: Section }[] = [
  { id: 'plan', section: 'devops' }, { id: 'code', section: 'devops' }, { id: 'build', section: 'devops' }, { id: 'test', section: 'devops' },
  { id: 'release', section: 'devops' }, { id: 'deploy', section: 'conteneurisation' }, { id: 'operate', section: 'infra' }, { id: 'monitor', section: 'observabilite' },
];

/** Point de la lemniscate (symbole ∞) pour t ∈ [0, 2π[. */
function point(t: number) {
  const d = 1 + Math.sin(t) ** 2;
  return { x: 200 + (150 * Math.cos(t)) / d, y: 70 + (150 * Math.sin(t) * Math.cos(t)) / d };
}
// Boucle de gauche (dev) : t autour de π ; boucle de droite (ops) : t autour de 0.
const T = [0.7, 0.9, 1.1, 1.3, -0.3, -0.1, 0.1, 0.3].map(k => k * Math.PI);

export default async function DevopsLoop({ locale, counts }: { locale: string; counts: Partial<Record<Section, number>> }) {
  const t = await getTranslations({ locale, namespace: 'blog' });
  const path = Array.from({ length: 121 }, (_, i) => point((i / 120) * 2 * Math.PI)).map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ') + 'Z';

  return (
    <section className={styles.loopBox} aria-labelledby="loop-title">
      <h2 id="loop-title" className={styles.loopTitle}>{t('loop.title')}</h2>
      <p className={styles.loopLead}>{t('loop.lead')}</p>
      <svg className={styles.loopSvg} viewBox="0 0 400 140" role="img" aria-label={t('loop.title')}>
        <path d={path} className={styles.loopPath} />
        {STAGES.map((s, i) => {
          const p = point(T[i]);
          return (
            <g key={s.id} className={styles.loopNode} data-ext={s.section !== 'devops' ? 'true' : undefined}>
              <circle cx={p.x} cy={p.y} r="9" />
              <text x={p.x} y={p.y + 3} textAnchor="middle">{i + 1}</text>
            </g>
          );
        })}
      </svg>
      <ol className={styles.loopSteps}>
        {STAGES.map(s => (
          <li key={s.id}>
            <b>{t(`loop.stages.${s.id}.name`)}</b>
            <span>{t(`loop.stages.${s.id}.desc`)}</span>
            {s.section === 'devops'
              ? <em>{t('loop.here')}</em>
              : <Link href={`/${locale}/blog?section=${s.section}`}>{t(`sections.${s.section}.name`)} ({counts[s.section] ?? 0}) →</Link>}
          </li>
        ))}
      </ol>
    </section>
  );
}
