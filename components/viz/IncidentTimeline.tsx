'use client';

import { useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

// Chiffres de l'incident (14:33 = t0) : diagnostic 14:36 → 15:40 = 64 min, mitigation 15:40 → 18:45 = 185 min.
const DIAG = 64;
const MITIG = 185;
const NO_ALERT_DELAY = 25; // sans alerte : remontée par les clients / le support
const TMAX = 280;
const REQ_PER_MIN = 200 * 60;
const ERR_RATE = 0.75; // ~2,3 M d'échecs sur ~3 M de requêtes
const BASE_LAT = 45;
const INCIDENT_LAT = 4200; // seq scan mesuré : ~4,2 s
const W = 300; // largeur de la frise (px)

type Phase = 0 | 1 | 2 | 3;

const clock = (t: number) => {
  const m = 14 * 60 + 33 + t;
  return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

/** Frise 3D d'un incident : détection, diagnostic, mitigation, résolution, avec métriques et notes de post-mortem. */
export default function IncidentTimeline({ locale }: { locale: Locale }) {
  const [t, setT] = useState(0);
  const [alert, setAlert] = useState(false);
  const [alertDelay, setAlertDelay] = useState(3);

  const d = alert ? alertDelay : NO_ALERT_DELAY;
  const ends = [d, d + DIAG, d + DIAG + MITIG];
  const phase: Phase = t < ends[0] ? 0 : t < ends[1] ? 1 : t < ends[2] ? 2 : 3;
  const active = t > 0 && t < ends[2];

  const latency = active ? INCIDENT_LAT : BASE_LAT;
  const errors = active ? Math.round(ERR_RATE * 100) : 0;
  const failed = Math.round(Math.min(t, ends[2]) * REQ_PER_MIN * ERR_RATE);
  const aware = t >= ends[0];

  const xOf = (m: number) => -W / 2 + (m / TMAX) * W;
  const segs = [
    { from: 0, to: ends[0], color: 'var(--accent-orange)', name: tr(locale, 'détection', 'detection') },
    { from: ends[0], to: ends[1], color: 'var(--accent-purple)', name: tr(locale, 'diagnostic', 'diagnosis') },
    { from: ends[1], to: ends[2], color: 'var(--accent)', name: tr(locale, 'mitigation', 'mitigation') },
    { from: ends[2], to: TMAX, color: 'var(--accent-green)', name: tr(locale, 'résolution', 'resolution') },
  ];

  const latH = 6 + (Math.min(latency, 5000) / 5000) * 90;
  const errH = 6 + (errors / 100) * 90;

  const notes: [string, string][] = [
    [
      `Détection : on note l’heure du premier signal et sa source (${alert ? 'alerte' : 'clients'}). ${t > 0 ? `${Math.max(0, Math.min(t, d))} min d’impact avant que quelqu’un sache.` : ''}`,
      `Detection: record the time of the first signal and its source (${alert ? 'alert' : 'customers'}). ${t > 0 ? `${Math.max(0, Math.min(t, d))} min of impact before anyone knows.` : ''}`,
    ],
    [
      'Diagnostic : on consigne toutes les hypothèses testées, fausses pistes comprises (le rollback du code), et pourquoi elles semblaient raisonnables.',
      'Diagnosis: record every hypothesis tested, dead ends included (the code rollback), and why they looked reasonable.',
    ],
    [
      'Mitigation : on distingue ce qui limite les dégâts de ce qui corrige vraiment. Un CREATE INDEX CONCURRENTLY dure ~2h35 : annoncer la durée, ne pas la promettre.',
      'Mitigation: separate what limits damage from what truly fixes it. A CREATE INDEX CONCURRENTLY takes ~2h35: announce the duration, do not promise it.',
    ],
    [
      'Résolution : on confirme par les métriques, pas à l’impression. Chaque action a un responsable, une échéance et un contrôle. Sans blâme : on décrit le système.',
      'Resolution: confirm with metrics, not gut feeling. Every action has an owner, a deadline and a check. Blameless: describe the system.',
    ],
  ];

  const status = (
    <span data-tone={active ? 'bad' : 'good'}>
      {`${clock(t)} UTC · ${segs[phase].name} · p99 ${latency >= 1000 ? `${(latency / 1000).toFixed(1)} s` : `${latency} ms`} · ${tr(locale, 'erreurs', 'errors')} ${errors} % · ${tr(locale, 'échecs cumulés', 'failed so far')} ${(failed / 1e6).toFixed(2)} M${aware || t === 0 ? '' : tr(locale, ' · personne ne le sait encore', ' · nobody knows yet')}`}
    </span>
  );

  const saved = (NO_ALERT_DELAY - alertDelay) * 60 * 200 * ERR_RATE;
  const tip = alert && t === 0
    ? tr(locale, `Alerte à ${alertDelay} min au lieu de ${NO_ALERT_DELAY} : environ ${Math.round(saved / 1000)} 000 requêtes échouées en moins.`, `Alert at ${alertDelay} min instead of ${NO_ALERT_DELAY}: about ${Math.round(saved / 1000)},000 fewer failed requests.`)
    : tr(locale, notes[phase][0], notes[phase][1]);

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · frise d’un incident', '3D model · an incident timeline')}
      controls={
        <>
          <label className={styles.field}>
            <span><b>{tr(locale, 'Temps écoulé', 'Elapsed time')}</b><b>{clock(t)} UTC · +{t} min</b></span>
            <input type="range" min={0} max={TMAX} value={t} onChange={e => setT(Number(e.target.value))} />
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={alert} onChange={e => setAlert(e.target.checked)} />
            {tr(locale, 'Alerte sur le p99 (sinon : les clients préviennent)', 'p99 alert (otherwise: customers tell us)')}
          </label>
          <label className={styles.field}>
            <span><b>{tr(locale, 'Délai de l’alerte (for:)', 'Alert delay (for:)')}</b><b>{alertDelay} min</b></span>
            <input type="range" min={1} max={10} value={alertDelay} disabled={!alert} onChange={e => setAlertDelay(Number(e.target.value))} />
          </label>
        </>
      }
      status={status}
      tip={tip}
    >
      <Scene3D label={tr(locale, 'Frise en quatre couches avec colonnes de latence et d’erreurs', 'Four-layer timeline with latency and error columns')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={300}>
        {segs.map((s, i) => {
          const w = Math.max(2, ((s.to - s.from) / TMAX) * W);
          const lit = i === phase;
          return (
            <Cuboid
              key={i}
              w={w} h={lit ? 20 : 12} d={90}
              x={(xOf(s.from) + xOf(s.from) + w) / 2} y={lit ? 94 : 98}
              color={s.color} opacity={lit ? 0.95 : 0.55}
              label={w > 46 ? s.name : undefined}
            />
          );
        })}
        {/* curseur de temps */}
        <Cuboid w={3} h={130} d={110} x={xOf(t)} y={40} color="var(--text-muted)" opacity={0.35} />
        {/* colonnes de métriques au niveau du curseur */}
        <Cuboid w={14} h={latH} d={14} x={xOf(t)} y={84 - latH / 2} z={-24} color="var(--accent-orange)" label="ms" />
        <Cuboid w={14} h={errH} d={14} x={xOf(t)} y={84 - errH / 2} z={24} color="var(--accent-red)" label="%" />
      </Scene3D>
    </VizFrame>
  );
}
