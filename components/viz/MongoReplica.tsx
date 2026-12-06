'use client';

import { Fragment, useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

type WriteConcern = '1' | 'majority';

interface State {
  oplog: number[];      // longueur d'oplog de chaque nœud
  alive: boolean[];
  primary: number | null;
  acked: number;        // documents acquittés au client
  lost: number;         // documents acquittés puis perdus par rollback
  elections: number;
}

const BATCH = 5;
const INITIAL: State = { oplog: [10, 10, 10], alive: [true, true, true], primary: 0, acked: 10, lost: 0, elections: 0 };

/** Élit le membre vivant le plus à jour si une majorité (2/3) est joignable. */
function elect(s: State): State {
  const alive = s.alive.map((a, i) => (a ? i : -1)).filter(i => i >= 0);
  if (alive.length < 2) return { ...s, primary: null };
  const best = alive.reduce((a, b) => (s.oplog[b] > s.oplog[a] ? b : a));
  const level = s.oplog[best];
  const oplog = s.oplog.map((o, i) => (s.alive[i] ? level : o));
  return {
    ...s,
    oplog,
    primary: best,
    lost: s.lost + Math.max(0, s.acked - level),
    acked: Math.min(s.acked, level),
    elections: s.elections + 1,
  };
}

const NAMES = ['mongo-1', 'mongo-2', 'mongo-3'];

/** Replica set 3 nœuds : élection, write concern et pertes d'écritures acquittées. */
export default function MongoReplica({ locale }: { locale: Locale }) {
  const [s, setS] = useState<State>(INITIAL);
  const [wc, setWc] = useState<WriteConcern>('1');
  const [lag, setLag] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const aliveCount = s.alive.filter(Boolean).length;
  const pendingDocs = s.primary === null ? 0 : s.oplog[s.primary] - s.acked;

  const write = () => {
    if (s.primary === null) {
      setMsg(tr(locale, 'Écriture refusée : pas de primary (quorum perdu).', 'Write rejected: no primary (quorum lost).'));
      return;
    }
    setMsg(null);
    setS(prev => {
      if (prev.primary === null) return prev;
      const before = prev.oplog[prev.primary];
      const after = before + BATCH;
      const replicatedTo = lag ? before : after;
      const oplog = prev.oplog.map((o, i) => (i === prev.primary ? after : prev.alive[i] ? replicatedTo : o));
      // w:1 acquitte tout de suite ; majority attend la réplication sur une majorité
      return { ...prev, oplog, acked: wc === '1' ? after : replicatedTo };
    });
  };

  const killPrimary = () => {
    if (s.primary === null) return;
    setMsg(null);
    const p = s.primary;
    setS(prev => elect({ ...prev, alive: prev.alive.map((a, i) => (i === p ? false : a)), primary: null }));
  };

  const restart = () => {
    setMsg(null);
    setS(prev => {
      const level = prev.primary === null ? -1 : prev.oplog[prev.primary];
      // un membre qui revient se resynchronise (rollback si en avance sur le primary)
      const next: State = {
        ...prev,
        alive: [true, true, true],
        oplog: prev.oplog.map(o => (level >= 0 ? level : o)),
      };
      return prev.primary === null ? elect(next) : next;
    });
  };

  const reset = () => { setS(INITIAL); setMsg(null); };

  const hasPrimary = s.primary !== null;
  const tone = !hasPrimary || s.lost > 0 ? 'bad' : 'good';
  const maxOp = 50;
  const hOf = (o: number) => 14 + Math.min(o, maxOp) * 2.2;

  const tip = !hasPrimary
    ? tr(locale, 'Sous la majorité (2 votants sur 3), aucune élection n’est possible : le replica set reste lisible mais n’accepte plus d’écritures. C’est voulu : évite le split-brain.', 'Below the majority (2 voters out of 3), no election is possible: the replica set stays readable but accepts no writes. This is by design: it prevents split-brain.')
    : s.lost > 0
      ? tr(locale, 'Ces documents avaient été acquittés avec w:1 mais n’existaient que sur l’ancien primary. Ils sont annulés (rollback) : utilisez w: "majority" pour les données qui comptent.', 'These documents were acknowledged with w:1 but only existed on the old primary. They get rolled back: use w: "majority" for data that matters.')
      : pendingDocs > 0
        ? tr(locale, `${pendingDocs} documents attendent la réplication : avec w: "majority" le client n’a pas encore reçu d’acquittement, donc rien n’est perdu en cas de panne.`, `${pendingDocs} documents are waiting for replication: with w: "majority" the client has not been acknowledged yet, so nothing is lost on failure.`)
        : tr(locale, 'Écrivez avec le retard de réplication activé puis tuez le primary, en w:1 puis en majority.', 'Write with replication lag on, then kill the primary, first with w:1 then with majority.');

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · replica set et write concern', '3D model · replica set and write concern')}
      controls={
        <>
          <div role="group" aria-label="write concern" className={styles.btnRow}>
            <button type="button" className={styles.btn} aria-pressed={wc === '1'} onClick={() => setWc('1')}>w:1</button>
            <button type="button" className={styles.btn} aria-pressed={wc === 'majority'} onClick={() => setWc('majority')}>w: &quot;majority&quot;</button>
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={lag} onChange={e => setLag(e.target.checked)} />
            {tr(locale, 'Réplication en retard (dernier lot non répliqué)', 'Replication lag (last batch not replicated)')}
          </label>
          <div className={styles.btnRow}>
            <button type="button" className={styles.btn} onClick={write}>{tr(locale, `Écrire ${BATCH} documents`, `Write ${BATCH} documents`)}</button>
            <button type="button" className={styles.btn} onClick={killPrimary} disabled={!hasPrimary}>{tr(locale, 'Tuer le primary', 'Kill the primary')}</button>
            <button type="button" className={styles.btn} onClick={restart}>{tr(locale, 'Relancer les nœuds', 'Restart nodes')}</button>
            <button type="button" className={styles.btn} onClick={reset}>{tr(locale, 'Réinitialiser', 'Reset')}</button>
          </div>
        </>
      }
      status={
        <span data-tone={tone}>
          {tr(
            locale,
            `Quorum ${aliveCount}/3 (majorité = 2) · ${hasPrimary ? `primary : ${NAMES[s.primary as number]}` : 'AUCUN primary'} · acquittés ${s.acked} · perdus ${s.lost}`,
            `Quorum ${aliveCount}/3 (majority = 2) · ${hasPrimary ? `primary: ${NAMES[s.primary as number]}` : 'NO primary'} · acked ${s.acked} · lost ${s.lost}`,
          )}
          {msg ? ` · ${msg}` : ''}
        </span>
      }
      tip={tip}
    >
      <Scene3D label={tr(locale, 'Replica set de trois nœuds avec leur oplog', 'Three-node replica set with their oplog')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser la vue', 'Reset view')} height={300}>
        <Cuboid w={330} h={10} d={110} y={110} color="var(--text-muted)" opacity={0.45} />
        {s.oplog.map((o, i) => {
          const x = (i - 1) * 110;
          const alive = s.alive[i];
          const isPrimary = s.primary === i;
          const total = hOf(o);
          const replicated = isPrimary
            ? Math.max(...s.oplog.filter((_, j) => j !== i && s.alive[j]), 0)
            : o;
          const baseH = isPrimary ? Math.min(total, hOf(replicated)) : total;
          const extraH = isPrimary ? total - baseH : 0;
          const color = !alive ? 'var(--accent-red)' : isPrimary ? 'var(--accent-green)' : 'var(--accent)';
          const label = isPrimary ? 'P' : alive ? 'S' : '✕';
          return (
            <Fragment key={i}>
              <Cuboid w={70} h={alive ? baseH : 14} d={70} x={x} y={105 - (alive ? baseH : 14) / 2} color={color} opacity={alive ? 0.95 : 0.4} label={label} />
              {extraH > 1 && (
                <Cuboid w={70} h={extraH} d={70} x={x} y={105 - baseH - extraH / 2} color="var(--accent-orange)" opacity={0.95} />
              )}
            </Fragment>
          );
        })}
      </Scene3D>
    </VizFrame>
  );
}
