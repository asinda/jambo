'use client';

import { useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

const OVERHEAD = 150; // Mi hors heap : metaspace, threads, buffers natifs

/** Mémoire d'un pod Java : limite, charge, et effet de -Xmx sur le OOMKill. */
export default function OomMemory({ locale }: { locale: Locale }) {
  const [limit, setLimit] = useState(512);
  const [traffic, setTraffic] = useState(60);
  const [capHeap, setCapHeap] = useState(false);

  const demand = 200 + traffic * 9;
  const usage = capHeap ? Math.min(demand, Math.round(limit * 0.75) + OVERHEAD) : demand;
  const killed = usage > limit;
  const ratio = usage / limit;
  const tone = killed ? 'bad' : ratio > 0.8 ? 'bad' : 'good';

  const MAX = 1536, H = 200;
  const limitH = (limit / MAX) * H;
  const useH = Math.max(4, (Math.min(usage, MAX) / MAX) * H);
  const color = killed ? 'var(--accent-red)' : ratio > 0.8 ? 'var(--accent-orange)' : 'var(--accent-green)';

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · mémoire d’un pod', '3D model · a pod’s memory')}
      controls={
        <>
          <label className={styles.field}>
            <span><b>limits.memory</b><b>{limit} Mi</b></span>
            <input type="range" min={128} max={MAX} step={64} value={limit} onChange={e => setLimit(Number(e.target.value))} />
          </label>
          <label className={styles.field}>
            <span><b>{tr(locale, 'Pic de trafic', 'Traffic peak')}</b><b>{traffic} %</b></span>
            <input type="range" min={0} max={100} value={traffic} onChange={e => setTraffic(Number(e.target.value))} />
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={capHeap} onChange={e => setCapHeap(e.target.checked)} />
            {tr(locale, 'Borner le heap (-XX:MaxRAMPercentage=75)', 'Cap the heap (-XX:MaxRAMPercentage=75)')}
          </label>
        </>
      }
      status={
        <span data-tone={tone}>
          {killed
            ? tr(locale, `OOMKilled · exit 137 · ${usage} Mi demandés > ${limit} Mi`, `OOMKilled · exit 137 · ${usage} Mi needed > ${limit} Mi`)
            : tr(locale, `OK · ${usage} / ${limit} Mi (${Math.round(ratio * 100)} %)`, `OK · ${usage} / ${limit} Mi (${Math.round(ratio * 100)} %)`)}
        </span>
      }
      tip={
        killed
          ? tr(locale, 'Le noyau tue le conteneur sans préavis : pas de log applicatif. Cherchez Last State: OOMKilled.', 'The kernel kills the container with no warning: no application log. Look for Last State: OOMKilled.')
          : ratio > 0.8
            ? tr(locale, 'Au-dessus de 80 % de la limite : c’est le seuil d’alerte recommandé, avant le crash.', 'Above 80% of the limit: this is the recommended alert threshold, before the crash.')
            : tr(locale, 'Requests = usage p50, limits = p99 + marge. Alertez à 80 %.', 'Requests = p50 usage, limits = p99 + margin. Alert at 80%.')
      }
    >
      <Scene3D label={tr(locale, 'Pod et colonne de mémoire', 'Pod and memory column')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={300}>
        {/* socle = nœud */}
        <Cuboid w={230} h={10} d={120} y={110} color="var(--text-muted)" opacity={0.55} />
        {/* limite : cage translucide */}
        <Cuboid w={70} h={limitH} d={70} x={-40} y={105 - limitH / 2} color="var(--accent)" opacity={0.18} />
        {/* usage réel */}
        <Cuboid w={56} h={useH} d={56} x={-40} y={105 - useH / 2} color={color} />
        {/* voisins sur le nœud */}
        <Cuboid w={50} h={70} d={50} x={50} y={70} color="var(--accent-purple)" opacity={0.85} label="pod B" />
        <Cuboid w={50} h={45} d={50} x={95} y={82} z={-10} color="var(--accent-orange)" opacity={0.85} label="pod C" />
      </Scene3D>
    </VizFrame>
  );
}
