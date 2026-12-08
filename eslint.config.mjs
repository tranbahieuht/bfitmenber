import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';
import { defineConfig, globalIgnores } from 'eslint/config';

export default defineConfig([
  ...nextVitals,
  ...nextTypescript,
  {
    // Private body photos are served from short-lived signed URLs. They must never pass
    // through the Next image optimiser, which would cache them under a shareable URL.
    files: ['components/body-progress.tsx', 'components/photo-slot.tsx', 'components/admin/**'],
    rules: { '@next/next/no-img-element': 'off' },
  },
  globalIgnores(['.next/**', 'out/**', 'next-env.d.ts']),
]);
