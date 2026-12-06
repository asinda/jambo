'use client';

import { Fragment, useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';
import local from './CkaDomains.module.css';

interface Domain { id: string; fr: string; en: string; weight: number; tau: number; color: string }

// Pondérations du programme CKA 2025 ; tau = heures pour atteindre ~63 % de maîtrise (hypothèse pédagogique).
const DOMAINS: Domain[] = [
  { id: 'ts', fr: 'Troubleshooting', en: 'Troubleshooting', weight: 30, tau: 14, color: 'var(--accent-red)' },
  { id: 'arch', fr: 'Cluster Architecture', en: 'Cluster Architecture', weight: 25, tau: 12, color: 'var(--accent)' },
  { id: 'net', fr: 'Services & Networking', en: 'Services & Networking', weight: 20, tau: 9, color: 'var(--accent-purple)' },
  { id: 'wl', fr: 'Workloads & Scheduling', en: 'Workloads & Scheduling', weight: 15, tau: 7, color: 'var(--accent-orange)' },
  { id: 'st', fr: 'Storage', en: 'Storage', weight: 10, tau: 5, color: 'var(--accent-green)' },
];
const PASS = 66;
const FLOOR = 0.3; // part du domaine déjà acquise sans révision (pratique du quotidien)
const SPEED_BONUS = 4; // points gagnés par la maîtrise des commandes impératives (gain de temps)

/** Estimation pédagogique (pas une prédiction) : maîtrise = 1 - exp(-h / tau). */
const mastery = (h: number, tau: number) => FLOOR + (1 - FLOOR) * (1 - Math.exp(-h / tau));

/** Colonnes 3D des domaines de la CKA : temps de révision par domaine et score estimé. */
export default function CkaDomains({ locale }: { locale: Locale }) {
  const [hours, setHours] = useState<Record<string, number>>({ ts: 8, arch: 6, net: 4, wl: 3, st: 2 });
  const [speed, setSpeed] = useState(false);

  const parts = DOMAINS.map(d => ({ d, m: mastery(hours[d.id], d.tau) }));
  const raw = parts.reduce((s, p) => s + p.d.weight * p.m, 0);
  const score = Math.min(100, Math.round(raw + (speed ? SPEED_BONUS : 0)));
  const total = Object.values(hours).reduce((a, b) => a + b, 0);
  const pass = score >= PASS;

  // domaine où une heure de plus rapporte le plus de points
  const best = DOMAINS.map(d => ({ d, gain: d.weight * (mastery(hours[d.id] + 1, d.tau) - mastery(hours[d.id], d.tau)) }))
    .sort((a, b) => b.gain - a.gain)[0].d;

  const tip = pass
    ? tr(locale, `Marge de sécurité : ${score - PASS} pts. Évitez de sur-réviser un domaine déjà solide, une heure de plus rapporte le plus en « ${best.fr} ».`, `Safety margin: ${score - PASS} pts. Avoid over-revising a solid domain: an extra hour pays most in “${best.en}”.`)
    : tr(locale, `Il manque ${PASS - score} pts. Priorité : « ${best.fr} » (poids élevé, maîtrise encore faible). Le troubleshooting pèse à lui seul le tiers du score.`, `${PASS - score} pts short. Priority: “${best.en}” (high weight, mastery still low). Troubleshooting alone is worth about a third of the score.`);

  const base = 105;
  const colW = 40;

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · les domaines de la CKA', '3D model · the CKA domains')}
      controls={
        <>
          <div className={local.sliders}>
            {DOMAINS.map(d => (
              <label key={d.id} className={styles.field}>
                <span><b>{tr(locale, d.fr, d.en)} (~{d.weight} %)</b><b>{hours[d.id]} h</b></span>
                <input type="range" min={0} max={20} value={hours[d.id]} onChange={e => setHours(h => ({ ...h, [d.id]: Number(e.target.value) }))} />
              </label>
            ))}
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={speed} onChange={e => setSpeed(e.target.checked)} />
            {tr(locale, 'Commandes impératives et vitesse maîtrisées', 'Imperative commands and speed mastered')}
          </label>
        </>
      }
      status={
        <span data-tone={pass ? 'good' : 'bad'}>
          {tr(
            locale,
            `Score estimé ~${score} % (seuil ${PASS} %) · ${total} h de révision · ${pass ? 'réussite probable' : 'insuffisant'}`,
            `Estimated score ~${score}% (pass mark ${PASS}%) · ${total} h of study · ${pass ? 'likely pass' : 'not enough'}`
          )}
        </span>
      }
      tip={tip}
    >
      <Scene3D label={tr(locale, 'Colonnes des cinq domaines, hauteur proportionnelle au poids', 'Columns for the five domains, height proportional to weight')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={300}>
        <Cuboid w={250} h={8} d={80} y={base + 4} color="var(--text-muted)" opacity={0.5} />
        {parts.map(({ d, m }, i) => {
          const full = d.weight * 5;
          const filled = Math.max(2, full * m);
          const x = (i - 2) * 50;
          return (
            <Fragment key={d.id}>
              <Cuboid w={colW} h={full} d={colW} x={x} y={base - full / 2} color={d.color} opacity={0.2} />
              <Cuboid w={colW - 8} h={filled} d={colW - 8} x={x} y={base - filled / 2} color={d.color} label={`${d.weight}`} />
            </Fragment>
          );
        })}
      </Scene3D>
    </VizFrame>
  );
}
