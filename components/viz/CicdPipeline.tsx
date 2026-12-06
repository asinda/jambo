'use client';

import { useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

type StageId = 'build' | 'test' | 'scan' | 'push' | 'deploy';
const STAGES: StageId[] = ['build', 'test', 'scan', 'push', 'deploy'];

// Durées illustratives (secondes), sans cache puis avec cache (layers Docker, DB Trivy, dépendances).
const DURATION: Record<StageId, [number, number]> = {
  build: [240, 70],
  test: [150, 110],
  scan: [110, 35],
  push: [30, 30],
  deploy: [60, 60],
};
const CANARY_WATCH = 180; // observation du canary avant promotion (s)

const fmt = (s: number) => `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;

/** Pipeline CI/CD en 3D : échec injecté, cache et déploiement progressif. */
export default function CicdPipeline({ locale }: { locale: Locale }) {
  const [failAt, setFailAt] = useState<StageId | 'none'>('none');
  const [cache, setCache] = useState(false);
  const [progressive, setProgressive] = useState(false);

  const names: Record<StageId, string> = {
    build: 'build',
    test: tr(locale, 'tests', 'test'),
    scan: tr(locale, 'scan CVE', 'CVE scan'),
    push: tr(locale, 'push', 'push'),
    deploy: tr(locale, 'déploiement', 'deploy'),
  };

  const failIdx = failAt === 'none' ? -1 : STAGES.indexOf(failAt);
  const ran = failIdx === -1 ? STAGES : STAGES.slice(0, failIdx + 1);
  const dur = (s: StageId) => {
    let t = DURATION[s][cache ? 1 : 0];
    if (s === 'deploy' && progressive) t += CANARY_WATCH;
    return t;
  };
  const total = ran.reduce((acc, s) => acc + dur(s), 0);

  const reachedProd = failIdx === -1 || failAt === 'deploy';
  // Échec au déploiement : sans canary 100 % du trafic est touché, avec canary 10 % puis rollback automatique.
  const exposure = failAt === 'deploy' ? (progressive ? 10 : 100) : 0;
  const tone = failAt === 'none' ? 'good' : exposure > 10 ? 'bad' : failAt === 'deploy' ? 'bad' : 'good';

  let statusText: string;
  if (failAt === 'none') {
    statusText = tr(locale, `Succès · ${fmt(total)} · version en production`, `Success · ${fmt(total)} · version live in production`);
  } else if (failAt === 'deploy') {
    statusText = tr(
      locale,
      `Échec au déploiement · ${exposure} % du trafic touché · ${progressive ? 'rollback auto' : 'rollback manuel'} · ${fmt(total)}`,
      `Deploy failed · ${exposure}% of traffic hit · ${progressive ? 'auto rollback' : 'manual rollback'} · ${fmt(total)}`,
    );
  } else {
    statusText = tr(
      locale,
      `Bloqué à « ${names[failAt]} » · rien n’atteint la production · ${fmt(total)} perdues`,
      `Blocked at “${names[failAt]}” · nothing reaches production · ${fmt(total)} spent`,
    );
  }

  let tip: string;
  if (failAt === 'deploy' && !progressive) {
    tip = tr(locale, 'Sans déploiement progressif, un mauvais build touche tous les utilisateurs avant que vous réagissiez. Essayez le canary.', 'Without a progressive rollout a bad build hits every user before you react. Try the canary.');
  } else if (failAt === 'deploy') {
    tip = tr(locale, 'Le canary limite le rayon d’explosion : 10 % du trafic, puis retour automatique à la version précédente.', 'The canary limits the blast radius: 10% of traffic, then automatic return to the previous version.');
  } else if (failAt !== 'none') {
    tip = tr(locale, 'Placez les contrôles bon marché et rapides en premier : l’échec arrive tôt, le dev corrige en minutes.', 'Put cheap, fast checks first: the failure comes early and the dev fixes it in minutes.');
  } else if (!cache) {
    tip = tr(locale, 'Activez le cache : layers Docker (cache-from type=gha), dépendances et base Trivy font gagner plusieurs minutes.', 'Turn the cache on: Docker layers (cache-from type=gha), dependencies and the Trivy DB save several minutes.');
  } else {
    tip = tr(locale, 'Visez un pipeline sous 10 minutes : au-delà, les équipes le contournent.', 'Aim for a pipeline under 10 minutes: beyond that, teams work around it.');
  }

  const baseY = 70;
  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · pipeline CI/CD', '3D model · CI/CD pipeline')}
      controls={
        <>
          <div className={styles.field}>
            <span id="cicd-fail-label"><b>{tr(locale, 'Injecter un échec à', 'Inject a failure at')}</b></span>
            <div className={styles.btnRow} role="group" aria-labelledby="cicd-fail-label">
              <button type="button" className={styles.btn} aria-pressed={failAt === 'none'} onClick={() => setFailAt('none')}>
                {tr(locale, 'aucun', 'none')}
              </button>
              {STAGES.map(s => (
                <button key={s} type="button" className={styles.btn} aria-pressed={failAt === s} onClick={() => setFailAt(s)}>
                  {names[s]}
                </button>
              ))}
            </div>
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={cache} onChange={e => setCache(e.target.checked)} />
            {tr(locale, 'Cache activé (layers, deps, base Trivy)', 'Cache on (layers, deps, Trivy DB)')}
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={progressive} onChange={e => setProgressive(e.target.checked)} />
            {tr(locale, 'Déploiement progressif (canary 10 %)', 'Progressive rollout (10% canary)')}
          </label>
        </>
      }
      status={<span data-tone={tone}>{statusText}</span>}
      tip={tip}
    >
      <Scene3D
        label={tr(locale, 'Étapes du pipeline en barres', 'Pipeline stages as bars')}
        hint={tr(locale, 'Glissez pour tourner · hauteur = durée', 'Drag to rotate · height = duration')}
        resetLabel={tr(locale, 'Réinitialiser', 'Reset')}
        height={300}
      >
        <Cuboid w={340} h={8} d={90} y={baseY + 4} color="var(--text-muted)" opacity={0.45} />
        {STAGES.map((s, i) => {
          const isRan = i < ran.length;
          const failed = i === failIdx;
          const h = 16 + dur(s) / 4;
          const color = failed ? 'var(--accent-red)' : isRan ? 'var(--accent-green)' : 'var(--text-muted)';
          const x = -140 + i * 70;
          return (
            <Cuboid key={s} w={46} h={h} d={56} x={x} y={baseY - h / 2} color={color} opacity={isRan ? 0.92 : 0.3} label={names[s]} />
          );
        })}
        {reachedProd && (
          <Cuboid
            w={30}
            h={exposure > 0 ? 10 + exposure / 3 : 26}
            d={30}
            x={160}
            y={baseY - (exposure > 0 ? 10 + exposure / 3 : 26) / 2}
            color={exposure > 0 ? 'var(--accent-red)' : 'var(--accent)'}
            label="prod"
          />
        )}
      </Scene3D>
    </VizFrame>
  );
}
