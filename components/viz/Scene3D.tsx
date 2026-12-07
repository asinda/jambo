'use client';

import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import styles from './Viz.module.css';

interface SceneProps {
  children: ReactNode;
  /** Rotation de départ (degrés). */
  rx?: number;
  ry?: number;
  height?: number;
  /** Échelle de la scène (0,82 par défaut : évite que les grandes scènes soient rognées). */
  scale?: number;
  label: string;
  hint: string;
  resetLabel: string;
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Scène 3D (transformations CSS, sans dépendance) : glisser pour tourner, flèches du clavier, bouton de remise à zéro. */
export function Scene3D({ children, rx = -22, ry = -28, height = 320, scale = 0.82, label, hint, resetLabel }: SceneProps) {
  const [rot, setRot] = useState({ x: rx, y: ry });
  const drag = useRef<{ x: number; y: number } | null>(null);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    drag.current = { x: e.clientX, y: e.clientY };
    setRot(r => ({ x: clamp(r.x - dy * 0.4, -80, 10), y: r.y + dx * 0.5 }));
  };
  const onUp = () => { drag.current = null; };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = 8;
    const d: Record<string, [number, number]> = { ArrowLeft: [0, -step], ArrowRight: [0, step], ArrowUp: [step, 0], ArrowDown: [-step, 0] };
    const v = d[e.key];
    if (!v) return;
    e.preventDefault();
    setRot(r => ({ x: clamp(r.x + v[0], -80, 10), y: r.y + v[1] }));
  };

  return (
    <div className={styles.sceneWrap}>
      <div
        className={styles.stage}
        style={{ minHeight: height }}
        role="img"
        aria-label={`${label}. ${hint}`}
        tabIndex={0}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
      >
        <div className={styles.world} style={{ transform: `scale(${scale}) rotateX(${rot.x}deg) rotateY(${rot.y}deg)` }}>{children}</div>
      </div>
      <div className={styles.sceneBar}>
        <span>{hint}</span>
        <button type="button" onClick={() => setRot({ x: rx, y: ry })}>{resetLabel}</button>
      </div>
    </div>
  );
}

interface CuboidProps {
  w: number; h: number; d: number;
  /** Centre du cuboïde (px) dans la scène. */
  x?: number; y?: number; z?: number;
  /** Couleur (toute valeur CSS). */
  color?: string;
  opacity?: number;
  label?: ReactNode;
  className?: string;
  style?: CSSProperties;
}

/** Pavé 3D à six faces. Le repère CSS a l'axe Y vers le bas : pour ancrer un pavé par le bas, y = bas − h / 2. */
export function Cuboid({ w, h, d, x = 0, y = 0, z = 0, color = 'var(--accent)', opacity = 1, label, className, style }: CuboidProps) {
  const base: CSSProperties = { background: color, opacity };
  return (
    <div className={`${styles.cuboid} ${className ?? ''}`} style={{ transform: `translate3d(${x}px, ${y}px, ${z}px)`, ...style }}>
      <i className={styles.face} style={{ ...base, width: w, height: h, left: -w / 2, top: -h / 2, transform: `translateZ(${d / 2}px)` }}>{label}</i>
      <i className={styles.face} style={{ ...base, width: w, height: h, left: -w / 2, top: -h / 2, transform: `rotateY(180deg) translateZ(${d / 2}px)`, filter: 'brightness(.7)' }} />
      <i className={styles.face} style={{ ...base, width: d, height: h, left: -d / 2, top: -h / 2, transform: `rotateY(90deg) translateZ(${w / 2}px)`, filter: 'brightness(.82)' }} />
      <i className={styles.face} style={{ ...base, width: d, height: h, left: -d / 2, top: -h / 2, transform: `rotateY(-90deg) translateZ(${w / 2}px)`, filter: 'brightness(.82)' }} />
      <i className={styles.face} style={{ ...base, width: w, height: d, left: -w / 2, top: -d / 2, transform: `rotateX(90deg) translateZ(${h / 2}px)`, filter: 'brightness(1.18)' }} />
      <i className={styles.face} style={{ ...base, width: w, height: d, left: -w / 2, top: -d / 2, transform: `rotateX(-90deg) translateZ(${h / 2}px)`, filter: 'brightness(.6)' }} />
    </div>
  );
}

/** Cadre commun : titre, scène, commandes, légende et mini-conseil réactif. */
export function VizFrame({ title, children, controls, status, tip }: { title: string; children: ReactNode; controls?: ReactNode; status?: ReactNode; tip?: ReactNode }) {
  return (
    <figure className={styles.frame}>
      <figcaption className={styles.frameTitle}>{title}</figcaption>
      <div className={styles.frameBody}>
        <div className={styles.frameScene}>{children}</div>
        <div className={styles.framePanel}>
          {controls}
          {status && <div className={styles.status} role="status" aria-live="polite">{status}</div>}
          {tip && <p className={styles.tip}>{tip}</p>}
        </div>
      </div>
    </figure>
  );
}
