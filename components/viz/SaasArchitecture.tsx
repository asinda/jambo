'use client';

import { useEffect, useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

interface Layer { id: string; fr: string; en: string; ms: number }

// Latences indicatives (ordres de grandeur) : la couche LLM domine tout le reste.
const LAYERS: Layer[] = [
  { id: 'client', fr: 'Client', en: 'Client', ms: 20 },
  { id: 'edge', fr: 'Edge / CDN', en: 'Edge / CDN', ms: 15 },
  { id: 'auth', fr: 'Auth', en: 'Auth', ms: 30 },
  { id: 'api', fr: 'API / Server Action', en: 'API / Server Action', ms: 40 },
  { id: 'db', fr: 'Base de données', en: 'Database', ms: 25 },
  { id: 'llm', fr: 'LLM', en: 'LLM', ms: 2500 },
];
const LLM = LAYERS.length - 1;
const COST_PER_CALL = 0.02; // $ par appel LLM (exemple : génération d'un document)
const HIT_RATE = 0.4; // part des requêtes servies par un cache sémantique
const ABUSE = 200; // requêtes d'un abuseur en une nuit
const FREE_QUOTA = 5; // quota par utilisateur et par mois

/** Requête qui traverse les couches d'un SaaS IA : panne, cache et limite d'usage. */
export default function SaasArchitecture({ locale }: { locale: Locale }) {
  const [failed, setFailed] = useState(-1);
  const [cache, setCache] = useState(false);
  const [limit, setLimit] = useState(false);
  const [hop, setHop] = useState(-1);
  const [running, setRunning] = useState(false);

  const stopAt = failed >= 0 ? failed : LLM;

  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => {
      if (hop >= stopAt) setRunning(false);
      else setHop(h => h + 1);
    }, 520);
    return () => clearTimeout(t);
  }, [running, hop, stopAt]);

  const send = () => { setHop(0); setRunning(true); };
  const pick = (i: number) => { setFailed(f => (f === i ? -1 : i)); setHop(-1); setRunning(false); };

  const baseLatency = LAYERS.slice(0, LLM).reduce((s, l) => s + l.ms, 0);
  const latency = Math.round(baseLatency + LAYERS[LLM].ms * (cache ? 1 - HIT_RATE : 1));
  const cost = COST_PER_CALL * (cache ? 1 - HIT_RATE : 1);
  const abuseCost = COST_PER_CALL * (limit ? FREE_QUOTA : ABUSE);
  const fmtLat = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`);

  const llmDown = failed === LLM;
  const blocked = failed >= 0 && !llmDown;
  const tone = blocked || (llmDown && !cache) || (!limit && ABUSE * COST_PER_CALL > 3) ? 'bad' : 'good';

  const statusText = blocked
    ? tr(locale, `Requête bloquée à « ${LAYERS[failed].fr} » · HTTP 5xx · coût 0 $`, `Request blocked at “${LAYERS[failed].en}” · HTTP 5xx · cost $0`)
    : llmDown
      ? cache
        ? tr(locale, `LLM en panne · environ ${Math.round(HIT_RATE * 100)} % des requêtes servies par le cache`, `LLM down · about ${Math.round(HIT_RATE * 100)}% of requests served from cache`)
        : tr(locale, 'LLM en panne · 100 % des générations échouent', 'LLM down · 100% of generations fail')
      : tr(
          locale,
          `OK · latence ~${fmtLat(latency)} · ~${cost.toFixed(3)} $ / requête · abus de ${ABUSE} req ≈ ${abuseCost.toFixed(2)} $`,
          `OK · latency ~${fmtLat(latency)} · ~$${cost.toFixed(3)} / request · ${ABUSE}-request abuse ≈ $${abuseCost.toFixed(2)}`
        );

  const tip = !limit
    ? tr(locale, 'Sans limite d’usage, une seule personne peut vider votre budget IA en une nuit. Comptez l’usage dès le premier commit.', 'Without a usage limit, one person can drain your AI budget overnight. Count usage from the very first commit.')
    : llmDown && !cache
      ? tr(locale, 'Le fournisseur LLM est un point de défaillance externe : prévoyez retry avec backoff, file asynchrone ou cache.', 'The LLM provider is an external point of failure: plan retry with backoff, an async queue or a cache.')
      : !cache
        ? tr(locale, 'Un cache sur les générations répétables réduit à la fois la latence et la facture. Mesurez le taux de hit avant de le généraliser.', 'A cache on repeatable generations cuts both latency and the bill. Measure the hit rate before rolling it out widely.')
        : tr(locale, 'Bien joué : limite d’usage + cache. Ajoutez du monitoring applicatif (taux de succès des générations, durée par appel).', 'Well done: usage limit + cache. Add application monitoring (generation success rate, duration per call).');

  const stepY = 34;
  const top = -((LAYERS.length - 1) * stepY) / 2;

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · le voyage d’une requête', '3D model · a request’s journey')}
      controls={
        <>
          <div className={styles.btnRow} role="group" aria-label={tr(locale, 'Simuler une panne', 'Simulate an outage')}>
            {LAYERS.slice(1).map((l, k) => {
              const i = k + 1;
              return (
                <button key={l.id} type="button" className={styles.btn} aria-pressed={failed === i} onClick={() => pick(i)}>
                  {tr(locale, `Panne : ${l.fr}`, `Outage: ${l.en}`)}
                </button>
              );
            })}
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={cache} onChange={e => setCache(e.target.checked)} />
            {tr(locale, 'Cache des générations (~40 % de hits)', 'Generation cache (~40% hits)')}
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={limit} onChange={e => setLimit(e.target.checked)} />
            {tr(locale, `Limite d’usage (${FREE_QUOTA} générations / mois)`, `Usage limit (${FREE_QUOTA} generations / month)`)}
          </label>
          <div className={styles.btnRow}>
            <button type="button" className={styles.btn} onClick={send} disabled={running}>
              {tr(locale, 'Envoyer une requête', 'Send a request')}
            </button>
          </div>
        </>
      }
      status={<span data-tone={tone}>{statusText}</span>}
      tip={tip}
    >
      <Scene3D label={tr(locale, 'Couches du SaaS empilées, du client au LLM', 'SaaS layers stacked, from client to LLM')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={320}>
        {LAYERS.map((l, i) => {
          const isFailed = failed === i;
          const reached = hop >= i && i <= stopAt;
          const color = isFailed ? 'var(--accent-red)' : reached ? 'var(--accent-green)' : i === LLM ? 'var(--accent-purple)' : 'var(--accent)';
          const beyond = failed >= 0 && i > failed;
          return (
            <Cuboid
              key={l.id}
              w={150}
              h={22}
              d={70}
              y={top + i * stepY}
              color={color}
              opacity={beyond ? 0.25 : reached || isFailed ? 0.95 : 0.6}
              label={tr(locale, l.fr, l.en)}
            />
          );
        })}
        {/* requête */}
        {hop >= 0 && <Cuboid w={14} h={14} d={14} x={105} y={top + Math.min(hop, stopAt) * stepY} color="var(--accent-orange)" />}
        {/* garde-fous */}
        {limit && <Cuboid w={14} h={22} d={70} x={-90} y={top + 3 * stepY} color="var(--accent-green)" opacity={0.9} label="RL" />}
        {cache && <Cuboid w={14} h={22} d={70} x={-90} y={top + LLM * stepY} color="var(--accent-orange)" opacity={0.9} label="$" />}
      </Scene3D>
    </VizFrame>
  );
}
