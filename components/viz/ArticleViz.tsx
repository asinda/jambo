'use client';

import dynamic from 'next/dynamic';
import type { ComponentType } from 'react';
import type { Locale } from './i18n';

type VizComp = ComponentType<{ locale: Locale }>;

/** Nom utilisé dans `[[viz:nom]]` → composant. Chargés à la demande : un article ne paie que son visuel. */
const REGISTRY: Record<string, VizComp> = {
  'oom-memory': dynamic(() => import('./OomMemory')),
  'saas-architecture': dynamic(() => import('./SaasArchitecture')),
  'cka-domains': dynamic(() => import('./CkaDomains')),
  'agent-loop': dynamic(() => import('./AgentLoop')),
  'cicd-pipeline': dynamic(() => import('./CicdPipeline')),
  'devsecops-stages': dynamic(() => import('./DevsecopsStages')),
  'k8s-cluster': dynamic(() => import('./K8sCluster')),
  'mongo-replica': dynamic(() => import('./MongoReplica')),
  'obs-stack': dynamic(() => import('./ObsStack')),
  'opensearch-cluster': dynamic(() => import('./OpensearchCluster')),
  'incident-timeline': dynamic(() => import('./IncidentTimeline')),
};

export default function ArticleViz({ name, locale }: { name: string; locale: Locale }) {
  const Comp = REGISTRY[name];
  return Comp ? <Comp locale={locale} /> : null;
}
