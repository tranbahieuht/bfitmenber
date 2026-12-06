import type { ComponentProps } from 'react';

export function GlassSurface({ className = '', ...props }: ComponentProps<'section'>) {
  return <section {...props} className={`glass-surface ${className}`} />;
}

export function GlassButton({ className = '', type = 'button', ...props }: ComponentProps<'button'>) {
  return <button {...props} type={type} className={`glass-button ${className}`} />;
}
