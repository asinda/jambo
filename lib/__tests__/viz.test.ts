import { describe, it, expect } from 'vitest';
import { splitViz } from '../viz';

describe('splitViz', () => {
  it('renvoie le HTML tel quel sans marqueur', () => {
    expect(splitViz('<p>a</p>')).toEqual([{ type: 'html', html: '<p>a</p>' }]);
  });
  it('découpe autour du marqueur', () => {
    expect(splitViz('<h2>x</h2><p>[[viz:oom-memory]]</p><p>y</p>')).toEqual([
      { type: 'html', html: '<h2>x</h2>' },
      { type: 'viz', name: 'oom-memory' },
      { type: 'html', html: '<p>y</p>' },
    ]);
  });
  it('gère plusieurs marqueurs et ignore le texte en ligne', () => {
    const c = splitViz('<p>[[viz:a]]</p><p>texte [[viz:b]]</p><p>[[viz:c]]</p>');
    expect(c.filter(x => x.type === 'viz').map(x => (x as { name: string }).name)).toEqual(['a', 'c']);
  });
});
