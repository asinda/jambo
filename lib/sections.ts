/** Onglets du blog : un article appartient à UNE section, déduite de ses tags (la plus représentée l'emporte). */
export const SECTIONS = ['devops', 'ai', 'observabilite', 'infra', 'conteneurisation'] as const;
export type Section = (typeof SECTIONS)[number];

/** Ordre de départage à score égal (du plus spécifique au plus générique). */
const PRIORITY: Section[] = ['ai', 'observabilite', 'conteneurisation', 'infra', 'devops'];

/** Fragments de tags (minuscules, sans accent). Tag de 3 caractères ou moins : égalité exacte ; sinon « contient ». */
const MATCHERS: Record<Section, string[]> = {
  ai: ['ai', 'ia', 'llm', 'claude', 'openai', 'gpt', 'gemini', 'agent', 'mcp', 'rag', 'genai'],
  observabilite: ['observabilit', 'prometheus', 'grafana', 'loki', 'tempo', 'monitoring', 'tracing', 'otel', 'opentelemetry', 'opensearch', 'elk'],
  conteneurisation: ['kubernetes', 'k8s', 'kubectl', 'docker', 'container', 'conteneur', 'helm', 'podman', 'cka', 'oom'],
  infra: ['terraform', 'ansible', 'iac', 'infra', 'cloud', 'sre', 'incident', 'postmortem', 'post-mortem', 'mongodb', 'postgres', 'database', 'reseau', 'network', 'linux', 'rhel'],
  devops: ['devops', 'ci/cd', 'ci_cd', 'cicd', 'ci-cd', 'github-actions', 'gitlab', 'automatisation', 'automation', 'pipeline', 'gitops'],
};

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const matches = (tag: string, m: string) => (m.length <= 3 ? tag === m : tag.includes(m));

export function sectionOf(tags: string[]): Section {
  const norm = tags.map(fold);
  let best: Section = 'devops';
  let bestScore = 0;
  for (const s of PRIORITY) {
    const score = norm.filter(t => MATCHERS[s].some(m => matches(t, m))).length;
    if (score > bestScore) { best = s; bestScore = score; }
  }
  return best;
}

export function isSection(v: string | undefined): v is Section {
  return !!v && (SECTIONS as readonly string[]).includes(v);
}

/** Un article n'apparaît que dans sa propre section (pas de doublon entre onglets). */
export function inSection(tags: string[], section: Section): boolean {
  return sectionOf(tags) === section;
}
