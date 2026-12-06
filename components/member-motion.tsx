import { useEffect, type RefObject } from 'react';

export const timing = {
  micro: .16,
  hover: .24,
  layout: .38,
  page: .3,
  ease: [.22, .72, .22, 1] as const,
};

export const layoutSpring = { type: 'spring', stiffness: 350, damping: 35 } as const;

const controls = 'button, a[href], summary, select, .autonomy-options label';

export function useGlassPointer(root: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const shell = root.current;
    if (!shell) return;
    const fine = window.matchMedia('(any-hover: hover) and (any-pointer: fine) and (prefers-reduced-motion: no-preference)');
    const reducedData = window.matchMedia('(prefers-reduced-data: reduce)');
    const lowPower = navigator.hardwareConcurrency <= 4;
    const parent = document.documentElement;
    let frame = 0;
    let point: { x: number; y: number } | undefined;
    let fit = false;
    type Target = { node: HTMLElement; bounds: DOMRect; x: number; y: number };
    let control: Target | undefined;
    let surface: Target | undefined;

    function activate(previous: Target | undefined, node: HTMLElement | null, x: number, y: number) {
      if (previous?.node === node) return previous;
      previous?.node.removeAttribute('data-lit');
      if (!node) return undefined;
      const bounds = node.getBoundingClientRect();
      const target = { node, bounds, x: x - bounds.left, y: y - bounds.top };
      paint(target);
      node.setAttribute('data-lit', '');
      return target;
    }

    function paint({ node, bounds, x, y }: Target) {
      const set = (name: string, value: number) => node.style.setProperty(name, `${value.toFixed(2)}px`);
      set('--light-x', x);
      set('--light-y', y);
      set('--pull-x', Math.max(-3, Math.min(3, (x - bounds.width / 2) * .12)));
      set('--pull-y', Math.max(-3, Math.min(3, (y - bounds.height / 2) * .12)));
    }

    function tick() {
      frame = 0;
      if (!point) return;
      let moving = false;
      for (const target of [control, surface]) {
        if (!target) continue;
        if (fit) target.bounds = target.node.getBoundingClientRect();
        const dx = point.x - target.bounds.left - target.x;
        const dy = point.y - target.bounds.top - target.y;
        moving ||= Math.abs(dx) + Math.abs(dy) > .6;
        target.x += dx * .29;
        target.y += dy * .29;
        paint(target);
      }
      fit = false;
      if (moving) frame = requestAnimationFrame(tick);
    }

    function clear() {
      cancelAnimationFrame(frame);
      frame = 0;
      point = undefined;
      control?.node.removeAttribute('data-lit');
      surface?.node.removeAttribute('data-lit');
      control = surface = undefined;
    }

    function move(event: PointerEvent) {
      if (!fine.matches || document.hidden || event.pointerType !== 'mouse' || !(event.target instanceof Element)) return;
      const { clientX: x, clientY: y, target } = event;
      point = { x, y };
      const button = target.closest<HTMLElement>(controls);
      control = activate(control, button?.matches(':disabled, [aria-disabled="true"]') ? null : button, x, y);
      surface = reducedData.matches || lowPower
        ? undefined : activate(surface, target.closest<HTMLElement>('.orb-stage, .activity-card, .glass-surface'), x, y);
      if (!frame) frame = requestAnimationFrame(tick);
    }

    function invalidate() { fit = true; }
    function visibility() {
      parent.toggleAttribute('data-motion-paused', document.hidden);
      if (document.hidden) clear();
    }

    visibility();
    parent.toggleAttribute('data-motion-lite', lowPower);
    shell.addEventListener('pointermove', move, { passive: true });
    shell.addEventListener('pointerleave', clear);
    shell.addEventListener('pointercancel', clear);
    window.addEventListener('resize', invalidate, { passive: true });
    window.addEventListener('scroll', invalidate, { passive: true, capture: true });
    document.addEventListener('visibilitychange', visibility);
    fine.addEventListener('change', clear);
    reducedData.addEventListener('change', clear);
    return () => {
      clear();
      parent.removeAttribute('data-motion-paused');
      parent.removeAttribute('data-motion-lite');
      shell.removeEventListener('pointermove', move);
      shell.removeEventListener('pointerleave', clear);
      shell.removeEventListener('pointercancel', clear);
      window.removeEventListener('resize', invalidate);
      window.removeEventListener('scroll', invalidate, true);
      document.removeEventListener('visibilitychange', visibility);
      fine.removeEventListener('change', clear);
      reducedData.removeEventListener('change', clear);
    };
  }, [root]);
}
