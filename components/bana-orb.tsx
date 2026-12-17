export type OrbPhase = 'idle' | 'listening' | 'thinking' | 'responding' | 'updating' | 'completed' | 'error';

// A small avatar for BANA. The dot reflects what BANA is doing without any decorative animation.
export function BanaOrb({ phase, compact }: { phase: OrbPhase; compact: boolean }) {
  return (
    <div className={`orb-stage ${compact ? 'orb-compact' : ''}`} data-phase={phase} aria-hidden="true">
      <span className="bana-avatar">B<i /></span>
    </div>
  );
}
