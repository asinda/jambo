'use client';

import { useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

// Hypothèses pédagogiques (ordres de grandeur, pas des mesures) :
const RAM_PER_SERIES = 4e3; // octets de RAM par série active dans Prometheus (quelques Ko)
const BYTES_PER_SAMPLE = 1.5; // octets sur disque par échantillon (après compression TSDB)
const SCRAPE_S = 15; // intervalle de scrape
const LOGS_GB_DAY = 20; // logs compressés par jour
const TRACES_GB_DAY = 8; // traces échantillonnées par jour
const SCAN_GB_PER_S = 2; // débit de scan des logs (requête LogQL)

const fmtSeries = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} k` : `${n}`);
const fmtRam = (gb: number, fr: boolean) => (gb < 1 ? `${Math.max(1, Math.round(gb * 1000 / 10) * 10)} ${fr ? 'Mo' : 'MB'}` : `${+gb.toFixed(1)} ${fr ? 'Go' : 'GB'}`);
const fmtGB = (n: number) => (n >= 1000 ? `${+(n / 1000).toFixed(1)} To` : `${Math.round(n)} Go`);

/** Pile 3D métriques / logs / traces : cardinalité des labels, rétention et filtrage des requêtes. */
export default function ObsStack({ locale }: { locale: Locale }) {
  const [exp, setExp] = useState(4); // 10^exp séries sur la métrique la plus chargée
  const [retention, setRetention] = useState(15);
  const [filtered, setFiltered] = useState(true);

  const series = Math.round(10 ** exp);
  const ramGB = (series * RAM_PER_SERIES) / 1e9;
  const metricsDiskGB = (series / SCRAPE_S) * 86400 * BYTES_PER_SAMPLE * retention / 1e9;
  const logsGB = LOGS_GB_DAY * retention;
  const tracesGB = TRACES_GB_DAY * retention;
  const totalGB = metricsDiskGB + logsGB + tracesGB;

  const window = Math.min(retention, 7);
  const scanGB = LOGS_GB_DAY * window * (filtered ? 0.02 : 1);
  const logQuerySec = scanGB / SCAN_GB_PER_S;
  const promQuerySec = 0.2 + (series / 1e6) * 4;

  const metricsBad = series >= 1e6 || ramGB > 8;
  const logsBad = logQuerySec > 10;
  const tone = metricsBad || logsBad ? 'bad' : 'good';

  const hM = 30 + ((exp - 3) / 4) * 150;
  const hL = 20 + (retention / 90) * 160;
  const hT = 20 + (retention / 90) * 70;
  const base = 105;

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · la pile d’observabilité', '3D model · the observability stack')}
      controls={
        <>
          <label className={styles.field}>
            <span>
              <b>{tr(locale, 'Séries actives (cardinalité)', 'Active series (cardinality)')}</b>
              <b>{fmtSeries(series)}</b>
            </span>
            <input type="range" min={3} max={7} step={0.5} value={exp} onChange={e => setExp(Number(e.target.value))} aria-valuetext={`${fmtSeries(series)}`} />
          </label>
          <label className={styles.field}>
            <span>
              <b>{tr(locale, 'Rétention', 'Retention')}</b>
              <b>{retention} {tr(locale, 'jours', 'days')}</b>
            </span>
            <input type="range" min={3} max={90} value={retention} onChange={e => setRetention(Number(e.target.value))} />
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={filtered} onChange={e => setFiltered(e.target.checked)} />
            {tr(locale, 'LogQL : filtrer par labels avant le contenu', 'LogQL: filter by labels before content')}
          </label>
        </>
      }
      status={
        <span data-tone={tone}>
          {tr(
            locale,
            `Prometheus ~${fmtRam(ramGB, true)} de RAM · requête ~${+promQuerySec.toFixed(1)} s · Loki ~${+logQuerySec.toFixed(1)} s · stockage ~${fmtGB(totalGB)}`,
            `Prometheus ~${fmtRam(ramGB, false)} RAM · query ~${+promQuerySec.toFixed(1)} s · Loki ~${+logQuerySec.toFixed(1)} s · storage ~${fmtGB(totalGB)}`
          )}
        </span>
      }
      tip={
        metricsBad
          ? tr(locale, 'Un label à valeurs non bornées (user_id, URL brute, request_id) multiplie les séries. Mettez ces valeurs dans les logs ou les traces, pas dans les labels de métriques.', 'A label with unbounded values (user_id, raw URL, request_id) multiplies series. Put those values in logs or traces, not in metric labels.')
          : logsBad
            ? tr(locale, 'Sans filtre par labels, Loki scanne tout le volume compressé. Commencez toujours par le label le plus sélectif.', 'Without label filters, Loki scans the whole compressed volume. Always start with the most selective label.')
            : tr(locale, 'Gardez des labels bornés (service, méthode, code de statut) et une rétention adaptée à l’usage réel : on remonte rarement au-delà de 15 jours.', 'Keep labels bounded (service, method, status code) and a retention matched to real use: you rarely look back beyond 15 days.')
      }
    >
      <Scene3D label={tr(locale, 'Trois piliers : métriques, logs, traces, sous Grafana', 'Three pillars: metrics, logs, traces, under Grafana')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={300}>
        <Cuboid w={250} h={8} d={110} y={base + 4} color="var(--text-muted)" opacity={0.5} />
        <Cuboid w={56} h={hM} d={56} x={-80} y={base - hM / 2} color={metricsBad ? 'var(--accent-red)' : 'var(--accent-purple)'} label={tr(locale, 'métriques', 'metrics')} />
        <Cuboid w={56} h={hL} d={56} x={0} y={base - hL / 2} color={logsBad ? 'var(--accent-red)' : 'var(--accent)'} label="logs" />
        <Cuboid w={56} h={hT} d={56} x={80} y={base - hT / 2} color="var(--accent-orange)" label={tr(locale, 'traces', 'traces')} />
        {/* Grafana : dalle posée sur les trois piliers */}
        <Cuboid w={230} h={12} d={70} y={base - 195} color={tone === 'bad' ? 'var(--accent-orange)' : 'var(--accent-green)'} opacity={0.85} label="Grafana" />
      </Scene3D>
    </VizFrame>
  );
}
