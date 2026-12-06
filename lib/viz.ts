/**
 * Visuels interactifs dans les articles : une ligne `[[viz:nom]]` seule dans le Markdown
 * devient un composant (le HTML des articles est assaini, on ne peut pas y mettre de balise).
 */
export type Chunk = { type: 'html'; html: string } | { type: 'viz'; name: string };

const MARKER = /<p>\s*\[\[viz:([a-z0-9-]+)\]\]\s*<\/p>/g;

export function splitViz(html: string): Chunk[] {
  const out: Chunk[] = [];
  let last = 0;
  for (const m of html.matchAll(MARKER)) {
    if (m.index > last) out.push({ type: 'html', html: html.slice(last, m.index) });
    out.push({ type: 'viz', name: m[1] });
    last = m.index + m[0].length;
  }
  if (last < html.length) out.push({ type: 'html', html: html.slice(last) });
  return out;
}
