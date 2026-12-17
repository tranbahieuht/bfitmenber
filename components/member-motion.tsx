export const timing = {
  micro: .14,
  hover: .2,
  layout: .3,
  page: .24,
  ease: [.22, .72, .22, 1] as const,
};

export const layoutSpring = { type: 'spring', stiffness: 420, damping: 38 } as const;
