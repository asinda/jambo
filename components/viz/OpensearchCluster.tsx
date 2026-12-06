'use client';

import { Fragment, useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

const NODES = 3;
const NODE_X = [-125, 0, 125];

interface Copy { id: number; primary: boolean }

/** Calcule le placement des copies de shards selon les nœuds vivants. */
function allocate(shards: number, replicas: number, alive: boolean[], rebalance: boolean) {
  const perNode: Copy[][] = Array.from({ length: NODES }, () => []);
  const unassigned: Copy[] = [];
  const aliveIdx = alive.map((a, i) => (a ? i : -1)).filter(i => i >= 0);
  let redShards = 0;
  let unassignedReplicas = 0;

  for (let id = 0; id < shards; id++) {
    // placement initial : la copie c du shard id est sur le nœud (id + c) % 3
    const homes = Array.from({ length: replicas + 1 }, (_, c) => (id + c) % NODES);
    const live = homes.filter(n => alive[n]);
    if (live.length === 0) {
      redShards++;
      unassigned.push({ id, primary: true });
      for (let r = 0; r < replicas; r++) unassigned.push({ id, primary: false });
      continue;
    }
    // si le nœud du primaire est tombé, le premier réplica vivant est promu
    live.forEach((n, k) => perNode[n].push({ id, primary: k === 0 }));
    let placed = live.length;
    if (rebalance) {
      const target = Math.min(replicas + 1, aliveIdx.length);
      while (placed < target) {
        const candidates = aliveIdx.filter(n => !perNode[n].some(c => c.id === id));
        if (!candidates.length) break;
        const n = candidates.reduce((a, b) => (perNode[b].length < perNode[a].length ? b : a));
        perNode[n].push({ id, primary: false });
        placed++;
      }
    }
    for (let r = placed; r < replicas + 1; r++) {
      unassigned.push({ id, primary: false });
      unassignedReplicas++;
    }
  }
  return { perNode, unassigned, redShards, unassignedReplicas };
}

/** Cluster OpenSearch 3 nœuds : shards primaires/réplicas, panne d'un nœud, statut vert/jaune/rouge. */
export default function OpensearchCluster({ locale }: { locale: Locale }) {
  const [shards, setShards] = useState(3);
  const [replicas, setReplicas] = useState(1);
  const [down, setDown] = useState<boolean[]>([false, false, false]);
  const [rebalance, setRebalance] = useState(false);

  const alive = down.map(d => !d);
  const aliveCount = alive.filter(Boolean).length;
  const { perNode, unassigned, redShards, unassignedReplicas } = allocate(shards, replicas, alive, rebalance);

  const total = shards * (replicas + 1);
  const active = perNode.reduce((n, l) => n + l.length, 0);
  const status: 'green' | 'yellow' | 'red' = redShards > 0 ? 'red' : unassignedReplicas > 0 ? 'yellow' : 'green';
  const tone = status === 'green' ? 'good' : 'bad';
  const maxLoad = Math.max(0, ...perNode.map(l => l.length));

  const toggleNode = (i: number) => setDown(d => d.map((v, j) => (j === i ? !v : v)));

  let tip: string;
  if (status === 'red') {
    tip = tr(locale,
      `Rouge : ${redShards} shard(s) sans aucune copie vivante, leurs données sont indisponibles et les écritures échouent. Sans réplica, la panne d’un nœud suffit. Diagnostic : GET _cluster/allocation/explain, puis restauration depuis un snapshot.`,
      `Red: ${redShards} shard(s) with no live copy, their data is unavailable and writes fail. Without a replica, a single node failure is enough. Diagnose with GET _cluster/allocation/explain, then restore from a snapshot.`);
  } else if (status === 'yellow') {
    tip = tr(locale,
      `Jaune : les données sont complètes (réplicas promus) mais ${unassignedReplicas} copie(s) manquent. ${aliveCount < replicas + 1 ? 'Il reste moins de nœuds que de copies : impossible de retrouver le vert sans nœud supplémentaire.' : 'Après index.unassigned.node_left.delayed_timeout (1 min), le cluster reconstruit la redondance : cochez la réallocation.'}`,
      `Yellow: data is complete (replicas promoted) but ${unassignedReplicas} copy(ies) are missing. ${aliveCount < replicas + 1 ? 'There are fewer nodes than copies: green is impossible without an extra node.' : 'After index.unassigned.node_left.delayed_timeout (1 min), the cluster rebuilds redundancy: tick reallocation.'}`);
  } else if (replicas === 0) {
    tip = tr(locale,
      'Vert, mais sans réplica : aucune tolérance à la panne. Passez à 1 réplica puis coupez un nœud pour comparer.',
      'Green, but with no replica: zero fault tolerance. Move to 1 replica, then cut a node to compare.');
  } else {
    tip = tr(locale,
      `Vert. Dimensionnez le disque pour la perte d’un nœud : en cas de panne d’un nœud, chacun des nœuds restants pourrait porter jusqu’à ${Math.ceil(total / Math.max(aliveCount - 1, 1))} copies.`,
      `Green. Size disk for losing a node: if a node fails, each remaining node could carry up to ${Math.ceil(total / Math.max(aliveCount - 1, 1))} copies.`);
  }

  const statusLabel = status.toUpperCase();

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · shards et réplicas d’un cluster', '3D model · a cluster’s shards and replicas')}
      controls={
        <>
          <label className={styles.field}>
            <span><b>{tr(locale, 'Shards primaires', 'Primary shards')}</b><b>{shards}</b></span>
            <input type="range" min={1} max={6} value={shards} onChange={e => setShards(Number(e.target.value))} />
          </label>
          <label className={styles.field}>
            <span><b>number_of_replicas</b><b>{replicas}</b></span>
            <input type="range" min={0} max={2} value={replicas} onChange={e => setReplicas(Number(e.target.value))} />
          </label>
          <div role="group" aria-label={tr(locale, 'Panne d’un nœud', 'Node failure')} className={styles.btnRow}>
            {down.map((d, i) => (
              <button key={i} type="button" className={styles.btn} aria-pressed={d} onClick={() => toggleNode(i)}>
                {d ? tr(locale, `Relancer N${i + 1}`, `Restart N${i + 1}`) : tr(locale, `Panne N${i + 1}`, `Fail N${i + 1}`)}
              </button>
            ))}
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={rebalance} onChange={e => setRebalance(e.target.checked)} />
            {tr(locale, 'Réallocation faite (délai de 1 min écoulé)', 'Reallocation done (1 min delay elapsed)')}
          </label>
        </>
      }
      status={
        <span data-tone={tone}>
          {tr(
            locale,
            `${statusLabel} · ${active}/${total} copies actives · ${unassigned.length} non assignées · ${aliveCount}/3 nœuds · max ${maxLoad}/nœud`,
            `${statusLabel} · ${active}/${total} copies active · ${unassigned.length} unassigned · ${aliveCount}/3 nodes · max ${maxLoad}/node`,
          )}
        </span>
      }
      tip={tip}
    >
      <Scene3D label={tr(locale, 'Trois nœuds OpenSearch portant des shards primaires et réplicas', 'Three OpenSearch nodes holding primary and replica shards')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={320}>
        <Cuboid w={390} h={10} d={175} y={110} z={38} color="var(--text-muted)" opacity={0.4} />
        {perNode.map((list, n) => (
          <Fragment key={n}>
            {alive[n]
              ? <Cuboid w={100} h={14} d={76} x={NODE_X[n]} y={98} color="var(--text-muted)" opacity={0.7} label={`N${n + 1}`} />
              : <Cuboid w={100} h={6} d={76} x={NODE_X[n]} y={102} color="var(--accent-red)" opacity={0.4} label="✕" />}
            {list.map(c => (
              <Cuboid
                key={`${c.id}-${c.primary ? 'p' : 'r'}`}
                w={24} h={20} d={24}
                x={NODE_X[n] + ((c.id % 3) - 1) * 31}
                y={81}
                z={c.id < 3 ? -18 : 18}
                color={c.primary ? 'var(--accent)' : 'var(--accent-purple)'}
                label={`${c.primary ? 'P' : 'R'}${c.id}`}
              />
            ))}
          </Fragment>
        ))}
        {unassigned.length > 0 && (
          <Cuboid w={210} h={4} d={50} y={103} z={86} color="var(--accent-orange)" opacity={0.3} />
        )}
        {unassigned.map((c, k) => (
          <Cuboid
            key={`u-${k}`}
            w={16} h={14} d={16}
            x={((k % 9) - 4) * 22}
            y={94}
            z={k < 9 ? 75 : 97}
            color={c.primary ? 'var(--accent-red)' : 'var(--accent-orange)'}
            opacity={0.9}
          />
        ))}
      </Scene3D>
    </VizFrame>
  );
}
