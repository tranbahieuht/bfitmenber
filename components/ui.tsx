import type { ComponentProps } from 'react';

export function Card({ className = '', ...props }: ComponentProps<'section'>) {
  return <section {...props} className={`card ${className}`} />;
}

export function Button({ className = '', type = 'button', ...props }: ComponentProps<'button'>) {
  return <button {...props} type={type} className={`btn ${className}`} />;
}

// The BFit mark is drawn from the brand file as a single-colour silhouette so it follows the text colour.
export function BrandMark({ className = '', label }: { className?: string; label?: string }) {
  return <span className={`brand-mark ${className}`} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export function BanaMark({ className = '' }: { className?: string }) {
  return <span className={`bana-mark ${className}`} aria-hidden="true">B</span>;
}
