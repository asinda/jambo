import { describe, it, expect } from 'vitest';
import { sectionOf } from '../sections';

describe('sectionOf', () => {
  it.each([
    [['kubernetes', 'debugging', 'SRE', 'OOM'], 'conteneurisation'],
    [['CI/CD', 'kubernetes', 'github-actions', 'devops'], 'devops'],
    [['observabilité', 'prometheus', 'grafana', 'SRE'], 'observabilite'],
    [['SaaS', 'architecture', 'devops', 'AI'], 'ai'],
    [['mongodb', 'devops', 'SRE', 'databases'], 'infra'],
    [['SRE', 'postmortem', 'postgresql', 'incidents'], 'infra'],
    [['rien'], 'devops'],
  ])('%j → %s', (tags, expected) => {
    expect(sectionOf(tags as string[])).toBe(expected);
  });
});

import { inSection } from '../sections';
describe('inSection', () => {
  it('aucun doublon : un article appartient à une seule section', () => {
    expect(inSection(['kubernetes', 'OOM'], 'conteneurisation')).toBe(true);
    expect(inSection(['kubernetes', 'OOM'], 'devops')).toBe(false);
    expect(inSection(['AI', 'claude-code'], 'devops')).toBe(false);
  });
});
