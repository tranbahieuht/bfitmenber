import { useInView } from 'motion/react';
import { useRef, useSyncExternalStore } from 'react';

export type OrbPhase = 'idle' | 'listening' | 'thinking' | 'responding' | 'updating' | 'completed' | 'error';

function subscribeVisibility(update: () => void) {
  document.addEventListener('visibilitychange', update);
  return () => document.removeEventListener('visibilitychange', update);
}

export function BanaOrb({ phase, compact }: { phase: OrbPhase; compact: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const visible = useInView(stage);
  const activeTab = useSyncExternalStore(subscribeVisibility, () => !document.hidden, () => true);
  const lowPower = useSyncExternalStore(subscribeVisibility,
    () => navigator.hardwareConcurrency <= 4 || window.matchMedia('(prefers-reduced-data: reduce)').matches,
    () => false);
  return (
    <div ref={stage} className={`orb-stage ${compact ? 'orb-compact' : ''}`} data-phase={phase}
      data-paused={!visible || !activeTab || undefined} data-lite={lowPower || undefined} aria-hidden="true">
      <div className="orb-art">
        <div className="orb-image" />
        <div className="orb-flow" />
        <div className="orb-reflection" />
      </div>
    </div>
  );
}
