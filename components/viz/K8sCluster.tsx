'use client';

import { useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';

type Cmd = 'none' | 'get' | 'describe' | 'cordon' | 'drain' | 'drain-blocked' | 'undo' | 'undo-noop';
type NodeState = 'ready' | 'cordoned' | 'drained';

const MIN_AVAILABLE = 4;
const BASE_NODES = [0, 0, 1, 1, 2, 2]; // nœud initial de chacun des 6 pods
const BAD_PODS = [0, 3]; // pods de la release défectueuse

const NODE_X = [-100, 0, 100];

export default function K8sCluster({ locale }: { locale: Locale }) {
  const [bad, setBad] = useState(true);
  const [nodeB, setNodeB] = useState<NodeState>('ready');
  const [pdb, setPdb] = useState(true);
  const [cmd, setCmd] = useState<Cmd>('none');

  // Placement des pods : un drain réussi déplace les pods du nœud B vers A et C.
  let moved = 0;
  const pods = BASE_NODES.map((n, i) => {
    let node = n;
    if (nodeB === 'drained' && n === 1) node = moved++ % 2 === 0 ? 0 : 2;
    return { node, bad: bad && BAD_PODS.includes(i) };
  });
  const badCount = pods.filter(p => p.bad).length;
  const healthy = pods.length - badCount;

  const run = (c: Cmd) => {
    if (c === 'cordon') {
      if (nodeB === 'ready') setNodeB('cordoned');
      setCmd('cordon');
    } else if (c === 'drain') {
      if (nodeB === 'drained') { setCmd('drain'); return; }
      const healthyOnB = pods.filter(p => p.node === 1 && !p.bad).length;
      const blocked = pdb && healthy - healthyOnB < MIN_AVAILABLE;
      setNodeB(blocked ? 'cordoned' : 'drained'); // drain commence toujours par un cordon
      setCmd(blocked ? 'drain-blocked' : 'drain');
    } else if (c === 'undo') {
      if (bad) { setBad(false); setCmd('undo'); } else setCmd('undo-noop');
    } else {
      setCmd(c);
    }
  };
  const reset = () => { setBad(true); setNodeB('ready'); setCmd('none'); };

  const nodeColor = (i: number) => (i === 1 && nodeB !== 'ready' ? 'var(--accent-orange)' : 'var(--text-muted)');
  const slots = [0, 0, 0];

  const lines: Record<Cmd, [string, string]> = {
    none: [`${healthy}/6 Running · ${badCount} CrashLoopBackOff`, `${healthy}/6 Running · ${badCount} CrashLoopBackOff`],
    get: [`kubectl get pods -o wide : ${healthy}/6 Ready${badCount ? `, ${badCount} CrashLoopBackOff` : ''}`, `kubectl get pods -o wide: ${healthy}/6 Ready${badCount ? `, ${badCount} CrashLoopBackOff` : ''}`],
    describe: bad
      ? ['describe pod : Back-off restarting failed container (exit 1)', 'describe pod: Back-off restarting failed container (exit 1)']
      : ['describe pod : aucun événement Warning', 'describe pod: no Warning events'],
    cordon: ['node/node-b cordoned : plus de nouveaux pods, les existants restent', 'node/node-b cordoned: no new pods, existing ones stay'],
    drain: ['node/node-b drained : ses pods ont été replanifiés sur node-a et node-c', 'node/node-b drained: its pods were rescheduled on node-a and node-c'],
    'drain-blocked': [`Cannot evict pod : violerait le PDB (minAvailable ${MIN_AVAILABLE}, ${healthy} sains)`, `Cannot evict pod: would violate the PDB (minAvailable ${MIN_AVAILABLE}, ${healthy} healthy)`],
    undo: ['deployment/api rolled back : 6/6 Ready sur v1', 'deployment/api rolled back: 6/6 Ready on v1'],
    'undo-noop': ['rollout undo : déjà sur la révision saine, rien à corriger', 'rollout undo: already on the healthy revision, nothing to fix'],
  };

  const tones: Record<Cmd, 'good' | 'bad'> = {
    none: bad ? 'bad' : 'good', get: bad ? 'bad' : 'good', describe: bad ? 'bad' : 'good',
    cordon: 'good', drain: 'good', 'drain-blocked': 'bad', undo: 'good', 'undo-noop': 'good',
  };

  const tips: Record<Cmd, [string, string]> = {
    none: ['Une release v2 est cassée. Commencez par lire : get, puis describe.', 'A v2 release is broken. Start by reading: get, then describe.'],
    get: ['Lecture seule : sans danger. Il répond à « quoi ? », pas à « pourquoi ? ».', 'Read-only: safe. It answers "what?", not "why?".'],
    describe: ['Les Events en bas disent pourquoi. Ajoutez logs --previous pour voir ce que l’appli a dit avant de planter.', 'The Events at the bottom say why. Add logs --previous to see what the app said before crashing.'],
    cordon: ['cordon ne déplace rien : il empêche seulement de nouveaux pods. Pensez à uncordon après.', 'cordon moves nothing: it only prevents new pods. Remember uncordon afterwards.'],
    drain: ['drain = cordon + éviction qui respecte les PDB. Prévoyez --ignore-daemonsets et --delete-emptydir-data.', 'drain = cordon + eviction honoring PDBs. Plan for --ignore-daemonsets and --delete-emptydir-data.'],
    'drain-blocked': ['Le PDB protège la disponibilité : réparez d’abord la release (rollout undo), puis réessayez le drain.', 'The PDB protects availability: fix the release first (rollout undo), then retry the drain.'],
    undo: ['Retour à l’ancien ReplicaSet, déjà testé : le bon premier réflexe avant de diagnostiquer longuement.', 'Back to the old, already-tested ReplicaSet: the right first reflex before a long diagnosis.'],
    'undo-noop': ['Un undo de plus reviendrait à la révision précédente : vérifiez toujours rollout history avant.', 'Another undo would go back one more revision: always check rollout history first.'],
  };

  const t = (pair: [string, string]) => tr(locale, pair[0], pair[1]);

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · un cluster Kubernetes', '3D model · a Kubernetes cluster')}
      controls={
        <>
          <div className={styles.btnRow} role="group" aria-label={tr(locale, 'Commandes kubectl', 'kubectl commands')}>
            <button type="button" className={styles.btn} onClick={() => run('get')} aria-pressed={cmd === 'get'}>get pods</button>
            <button type="button" className={styles.btn} onClick={() => run('describe')} aria-pressed={cmd === 'describe'}>describe</button>
            <button type="button" className={styles.btn} onClick={() => run('cordon')} aria-pressed={cmd === 'cordon'}>cordon node-b</button>
            <button type="button" className={styles.btn} onClick={() => run('drain')} aria-pressed={cmd === 'drain' || cmd === 'drain-blocked'}>drain node-b</button>
            <button type="button" className={styles.btn} onClick={() => run('undo')} aria-pressed={cmd === 'undo'}>rollout undo</button>
            <button type="button" className={styles.btn} onClick={reset}>{tr(locale, 'Réinitialiser', 'Reset')}</button>
          </div>
          <label className={styles.toggle}>
            <input type="checkbox" checked={pdb} onChange={e => setPdb(e.target.checked)} />
            {tr(locale, `PodDisruptionBudget (minAvailable: ${MIN_AVAILABLE})`, `PodDisruptionBudget (minAvailable: ${MIN_AVAILABLE})`)}
          </label>
        </>
      }
      status={<span data-tone={tones[cmd]}>{t(lines[cmd])}</span>}
      tip={t(tips[cmd])}
    >
      <Scene3D label={tr(locale, 'Cluster : control plane, trois nœuds et six pods', 'Cluster: control plane, three nodes and six pods')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser la vue', 'Reset view')} height={300}>
        <Cuboid w={300} h={26} d={34} y={84} z={-110} color="var(--accent)" opacity={0.85} label="control-plane" />
        {NODE_X.map((x, i) => (
          <Cuboid key={x} w={84} h={16} d={140} x={x} y={110} color={nodeColor(i)} opacity={0.7} label={i === 1 && nodeB !== 'ready' ? `node-b${nodeB === 'cordoned' ? ' ⛔' : ''}` : `node-${'abc'[i]}`} />
        ))}
        {pods.map((p, i) => {
          const slot = slots[p.node]++;
          const z = -45 + slot * 45;
          return (
            <Cuboid
              key={i}
              w={30} h={30} d={30}
              x={NODE_X[p.node]} y={87} z={z}
              color={p.bad ? 'var(--accent-red)' : 'var(--accent-green)'}
              opacity={0.92}
              label={`p${i + 1}`}
            />
          );
        })}
      </Scene3D>
    </VizFrame>
  );
}
