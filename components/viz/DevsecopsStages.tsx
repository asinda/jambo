'use client';

import { useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

type ControlId = 'secrets' | 'sast' | 'deps' | 'image' | 'iac' | 'dast';

interface Control {
  id: ControlId;
  fr: string;
  en: string;
  vulns: number; // vulnérabilités illustratives de cette catégorie dans la MR
  seconds: number; // durée illustrative du job
}

// Ordre = du plus tôt (haut de la pile) au plus tard (bas).
const CONTROLS: Control[] = [
  { id: 'secrets', fr: 'Secrets', en: 'Secrets', vulns: 3, seconds: 10 },
  { id: 'sast', fr: 'SAST', en: 'SAST', vulns: 5, seconds: 60 },
  { id: 'deps', fr: 'Dépendances', en: 'Dependencies', vulns: 6, seconds: 40 },
  { id: 'image', fr: 'Image', en: 'Image', vulns: 4, seconds: 90 },
  { id: 'iac', fr: 'IaC', en: 'IaC', vulns: 3, seconds: 20 },
  { id: 'dast', fr: 'DAST', en: 'DAST', vulns: 4, seconds: 300 },
];

const COST_SHIFT_LEFT = 1; // corrigé dans la MR
const COST_LATE = 4; // corrigé après merge
const COST_PROD = 30; // incident en production
const TOTAL_VULNS = CONTROLS.reduce((a, c) => a + c.vulns, 0);

/** Couches DevSecOps empilées : contrôles actifs, vulnérabilités bloquées ou échappées, coût du shift-left. */
export default function DevsecopsStages({ locale }: { locale: Locale }) {
  const [on, setOn] = useState<Record<ControlId, boolean>>({ secrets: true, sast: true, deps: true, image: false, iac: false, dast: false });
  const [shiftLeft, setShiftLeft] = useState(true);

  const toggle = (id: ControlId) => setOn(o => ({ ...o, [id]: !o[id] }));
  const setAll = (v: boolean) => setOn({ secrets: v, sast: v, deps: v, image: v, iac: v, dast: v });

  const caught = CONTROLS.filter(c => on[c.id]).reduce((a, c) => a + c.vulns, 0);
  const escaped = TOTAL_VULNS - caught;
  const seconds = CONTROLS.filter(c => on[c.id]).reduce((a, c) => a + c.seconds, 0);
  const cost = caught * (shiftLeft ? COST_SHIFT_LEFT : COST_LATE) + escaped * COST_PROD;
  const tone = escaped === 0 ? 'good' : 'bad';

  const label = (c: Control) => tr(locale, c.fr, c.en);
  const mins = `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;

  const status = (
    <span data-tone={tone}>
      {tr(
        locale,
        `${caught} bloquées · ${escaped} en production · pipeline +${mins} · coût ${cost} u.`,
        `${caught} blocked · ${escaped} reach production · pipeline +${mins} · cost ${cost} u.`,
      )}
    </span>
  );

  let tip: string;
  if (escaped > 0) {
    const first = CONTROLS.find(c => !on[c.id] && c.vulns > 0)!;
    tip = tr(locale, `${escaped} vulnérabilités passent. Activez « ${label(first)} » : chaque catégorie non couverte part en production.`, `${escaped} vulnerabilities slip through. Enable “${label(first)}”: every uncovered category ships to production.`);
  } else if (!shiftLeft) {
    tip = tr(locale, 'Tout est bloqué, mais trop tard : lancez les contrôles dans la MR, corriger y coûte bien moins cher.', 'Everything is blocked, but too late: run the checks in the MR, fixing there costs far less.');
  } else if (on.dast && seconds > 480) {
    tip = tr(locale, 'Le DAST est lent : exécutez-le la nuit ou sur staging, gardez la MR sous 10 minutes.', 'DAST is slow: run it nightly or on staging and keep the MR under 10 minutes.');
  } else {
    tip = tr(locale, 'Shift-left : les contrôles rapides (secrets, SAST, deps) dans chaque MR, les lents en asynchrone.', 'Shift left: fast checks (secrets, SAST, deps) in every MR, slow ones asynchronously.');
  }

  const LAYER_H = 22, GAP = 6, TOP = -80;
  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · couches DevSecOps', '3D model · DevSecOps layers')}
      controls={
        <>
          <div className={styles.field}>
            <span id="devsecops-ctl-label"><b>{tr(locale, 'Contrôles actifs', 'Active controls')}</b></span>
            <div className={styles.btnRow} role="group" aria-labelledby="devsecops-ctl-label">
              {CONTROLS.map(c => (
                <button key={c.id} type="button" className={styles.btn} aria-pressed={on[c.id]} onClick={() => toggle(c.id)}>
                  {label(c)}
                </button>
              ))}
            </div>
            <div className={styles.btnRow}>
              <button type="button" className={styles.btn} onClick={() => setAll(true)}>{tr(locale, 'Tout activer', 'Enable all')}</button>
              <button type="button" className={styles.btn} onClick={() => setAll(false)}>{tr(locale, 'Tout couper', 'Disable all')}</button>
            </div>
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={shiftLeft} onChange={e => setShiftLeft(e.target.checked)} />
            {tr(locale, 'Shift-left : contrôles dans la MR', 'Shift-left: checks in the MR')}
          </label>
        </>
      }
      status={status}
      tip={tip}
    >
      <Scene3D
        label={tr(locale, 'Couches de sécurité empilées', 'Stacked security layers')}
        hint={tr(locale, 'Glissez pour tourner · rouge = passe en prod', 'Drag to rotate · red = ships to prod')}
        resetLabel={tr(locale, 'Réinitialiser', 'Reset')}
        height={320}
      >
        {CONTROLS.map((c, i) => {
          const active = on[c.id];
          const y = TOP + i * (LAYER_H + GAP);
          const leaked = active ? 0 : c.vulns;
          return (
            <div key={c.id}>
              <Cuboid
                w={190}
                h={LAYER_H}
                d={110}
                x={-30}
                y={y}
                color={active ? 'var(--accent-green)' : 'var(--text-muted)'}
                opacity={active ? 0.85 : 0.3}
                label={label(c)}
              />
              {leaked > 0 && (
                <Cuboid w={8 + leaked * 6} h={LAYER_H - 6} d={30} x={120 + leaked * 3} y={y} color="var(--accent-red)" label={String(leaked)} />
              )}
              {active && (
                <Cuboid w={8 + c.vulns * 6} h={LAYER_H - 6} d={30} x={-175 - c.vulns * 3} y={y} color="var(--accent)" opacity={0.7} label={String(c.vulns)} />
              )}
            </div>
          );
        })}
      </Scene3D>
    </VizFrame>
  );
}
