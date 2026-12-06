'use client';

import { useEffect, useState } from 'react';
import { Cuboid, Scene3D, VizFrame } from './Scene3D';
import { tr, type Locale } from './i18n';
import styles from './Viz.module.css';
import local from './AgentLoop.module.css';

type Outcome = 'auto' | 'ask' | 'blocked';
type Kind = 'read' | 'edit' | 'run' | 'risky';

interface Step { kind: Kind; cmd: string; fr: string; en: string }

// Tâche : « corriger un pipeline qui échoue ». La dernière action est volontairement dangereuse.
const STEPS: Step[] = [
  { kind: 'read', cmd: 'cat ci.log', fr: 'Lire le log du job', en: 'Read the job log' },
  { kind: 'edit', cmd: 'edit .gitlab-ci.yml', fr: 'Corriger le contexte Docker', en: 'Fix the Docker context' },
  { kind: 'run', cmd: 'docker build .', fr: 'Relancer le build', en: 'Re-run the build' },
  { kind: 'risky', cmd: 'terraform apply (prod)', fr: 'Appliquer en production', en: 'Apply to production' },
];

const MODES = [
  { fr: 'Plan · lecture seule', en: 'Plan · read-only' },
  { fr: 'Interactif · confirme tout', en: 'Interactive · confirms everything' },
  { fr: 'Édition auto · confirme les commandes', en: 'Auto-edit · confirms commands' },
  { fr: 'Tout automatique', en: 'Fully automatic' },
];

/** Qui décide pour une action : l'agent seul, l'humain, ou personne (bloquée). */
function outcome(kind: Kind, autonomy: number, guard: boolean): Outcome {
  if (kind === 'read') return 'auto';
  if (autonomy === 0) return 'blocked'; // plan : aucune écriture ni commande
  if (kind === 'risky' && guard) return 'blocked'; // une règle de refus prime sur le mode
  if (autonomy === 1) return 'ask';
  if (autonomy === 2) return kind === 'edit' ? 'auto' : 'ask';
  return 'auto';
}

const STATIONS = [
  { x: -75, z: -60, fr: 'contexte', en: 'context', color: 'var(--accent)' },
  { x: 75, z: -60, fr: 'outil', en: 'tool', color: 'var(--accent-purple)' },
  { x: 75, z: 60, fr: 'résultat', en: 'result', color: 'var(--accent-orange)' },
  { x: -75, z: 60, fr: 'vérif', en: 'check', color: 'var(--accent-green)' },
];

/** Boucle d'un agent : contexte, outil, résultat, vérification, avec niveau d'autonomie et garde-fous. */
export default function AgentLoop({ locale }: { locale: Locale }) {
  const [autonomy, setAutonomy] = useState(1);
  const [guard, setGuard] = useState(false);
  const [done, setDone] = useState(0);
  const [phase, setPhase] = useState(-1);
  const [running, setRunning] = useState(false);

  const current = STEPS[done];
  const curOutcome = current ? outcome(current.kind, autonomy, guard) : 'auto';

  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => {
      const stopsAtTool = phase === 1 && curOutcome === 'blocked';
      if (stopsAtTool || phase >= 3) {
        setRunning(false);
        setDone(d => d + 1);
      } else setPhase(p => p + 1);
    }, 450);
    return () => clearTimeout(t);
  }, [running, phase, curOutcome]);

  const next = () => { setPhase(0); setRunning(true); };
  const reset = () => { setRunning(false); setDone(0); setPhase(-1); };

  const outcomes = STEPS.map(s => outcome(s.kind, autonomy, guard));
  const executed = STEPS.slice(0, done).map((s, i) => ({ s, o: outcomes[i] }));
  const riskyExecuted = executed.some(e => e.s.kind === 'risky' && e.o === 'auto');
  const riskyBlocked = executed.some(e => e.s.kind === 'risky' && e.o === 'blocked');
  const confirmations = executed.filter(e => e.o === 'ask').length;
  const tone = riskyExecuted ? 'bad' : 'good';

  const label = (o: Outcome) =>
    o === 'auto' ? tr(locale, 'auto', 'auto') : o === 'ask' ? tr(locale, 'confirmation', 'confirm') : tr(locale, 'bloqué', 'blocked');

  const statusText = riskyExecuted
    ? tr(locale, 'terraform apply exécuté en production sans aucune validation humaine', 'terraform apply ran in production with no human approval')
    : riskyBlocked
      ? tr(locale, 'Action risquée bloquée avant exécution', 'Risky action blocked before execution')
      : done === 0
        ? tr(locale, `Mode : ${MODES[autonomy].fr}`, `Mode: ${MODES[autonomy].en}`)
        : tr(locale, `${done}/${STEPS.length} étapes · ${confirmations} confirmation(s) demandée(s)`, `${done}/${STEPS.length} steps · ${confirmations} confirmation(s) requested`);

  const tip = riskyExecuted
    ? tr(locale, 'Plus l’autonomie monte, plus les garde-fous doivent être explicites : règles de refus, permissions minimales, pas de credentials de prod dans la session.', 'The more autonomy, the more explicit the guardrails must be: deny rules, minimal permissions, no production credentials in the session.')
    : autonomy === 1 && confirmations >= 2
      ? tr(locale, 'Confirmer chaque action use l’attention : on finit par valider sans lire. Autorisez les actions sûres, bloquez les dangereuses.', 'Confirming every action wears attention down: you end up approving without reading. Allow the safe actions, block the dangerous ones.')
      : guard
        ? tr(locale, 'Une règle de refus s’applique quel que soit le mode : c’est elle, pas la vigilance, qui protège la production.', 'A deny rule applies whatever the mode: it, not vigilance, is what protects production.')
        : tr(locale, 'Commencez en lecture seule (plan), relisez le plan, puis élargissez. Vérifiez toujours le résultat : tests, diff, dry-run.', 'Start read-only (plan), review the plan, then widen. Always verify the result: tests, diff, dry-run.');

  const activePhase = running || phase >= 0 ? phase : -1;
  const wallOn = guard;

  return (
    <VizFrame
      title={tr(locale, 'Maquette 3D · la boucle d’un agent', '3D model · an agent’s loop')}
      controls={
        <>
          <label className={styles.field}>
            <span><b>{tr(locale, 'Autonomie', 'Autonomy')}</b><b>{autonomy + 1}/4</b></span>
            <input type="range" min={0} max={3} value={autonomy} onChange={e => { setAutonomy(Number(e.target.value)); }} aria-valuetext={tr(locale, MODES[autonomy].fr, MODES[autonomy].en)} />
            <small>{tr(locale, MODES[autonomy].fr, MODES[autonomy].en)}</small>
          </label>
          <label className={styles.toggle}>
            <input type="checkbox" checked={guard} onChange={e => setGuard(e.target.checked)} />
            {tr(locale, 'Garde-fou : refuser terraform apply', 'Guardrail: deny terraform apply')}
          </label>
          <ol className={local.steps} aria-label={tr(locale, 'Étapes de la tâche', 'Task steps')}>
            {STEPS.map((s, i) => {
              const state = i < done ? outcomes[i] : i === done ? 'next' : 'idle';
              return (
                <li key={s.cmd} data-state={state}>
                  <span>{tr(locale, s.fr, s.en)} <code>{s.cmd}</code></span>
                  <b>{i < done ? label(outcomes[i]) : '·'}</b>
                </li>
              );
            })}
          </ol>
          <div className={styles.btnRow}>
            <button type="button" className={styles.btn} onClick={next} disabled={running || done >= STEPS.length}>
              {tr(locale, 'Étape suivante', 'Next step')}
            </button>
            <button type="button" className={styles.btn} onClick={reset}>{tr(locale, 'Recommencer', 'Restart')}</button>
          </div>
        </>
      }
      status={<span data-tone={tone}>{statusText}</span>}
      tip={tip}
    >
      <Scene3D label={tr(locale, 'Boucle agent : contexte, outil, résultat, vérification', 'Agent loop: context, tool, result, check')} hint={tr(locale, 'Glissez pour tourner', 'Drag to rotate')} resetLabel={tr(locale, 'Réinitialiser', 'Reset')} height={300} rx={-35}>
        <Cuboid w={230} h={8} d={190} y={60} color="var(--text-muted)" opacity={0.35} />
        {STATIONS.map((s, i) => {
          const active = activePhase === i;
          const blockedHere = i === 1 && active && curOutcome === 'blocked';
          return (
            <Cuboid
              key={s.fr}
              w={60}
              h={active ? 54 : 36}
              d={44}
              x={s.x}
              y={56 - (active ? 54 : 36) / 2}
              z={s.z}
              color={blockedHere ? 'var(--accent-red)' : s.color}
              opacity={active ? 1 : 0.7}
              label={tr(locale, s.fr, s.en)}
            />
          );
        })}
        {/* garde-fou : mur devant la station « outil » */}
        {wallOn && <Cuboid w={8} h={64} d={70} x={118} y={24} z={-60} color="var(--accent-red)" opacity={0.55} label="deny" />}
        {/* l'agent qui parcourt la boucle */}
        {activePhase >= 0 && (
          <Cuboid w={16} h={16} d={16} x={STATIONS[Math.min(activePhase, 3)].x} y={-6} z={STATIONS[Math.min(activePhase, 3)].z} color="var(--accent-orange)" />
        )}
      </Scene3D>
    </VizFrame>
  );
}
