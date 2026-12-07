import Link from 'next/link';
import styles from '../styles/Editorial.module.css';

export interface Tab { href: string; label: string; count?: number; active: boolean }

/** Onglets de navigation (liens, donc une adresse par onglet). Même composant partout : blog, cours, mes lectures. */
export default function TabNav({ label, tabs }: { label: string; tabs: Tab[] }) {
  return (
    <nav className={styles.docTabs} aria-label={label}>
      {tabs.map(t => (
        <Link key={t.href} href={t.href} className={styles.docTab} aria-current={t.active ? 'page' : undefined}>
          {t.label}{t.count !== undefined && <span className={styles.docTabN}>{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
