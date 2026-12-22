import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

/**
 * Standalone Vitest config so `npx vitest run <spec>` resolves the same path
 * aliases as tsconfig.json (`@core/*`, `@shared/*`, …). The CI/`ng test` path
 * uses Angular's @angular/build:unit-test builder which already resolves these;
 * this file only makes DIRECT vitest invocations (fast single-file runs) work,
 * so spec files that import via `@core/...` don't fail with "Cannot find package".
 *
 * Keep the alias map in sync with tsconfig.json#compilerOptions.paths.
 */
const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@app': r('./src/app'),
      '@core': r('./src/app/core'),
      '@shared': r('./src/app/shared'),
      '@pages': r('./src/app/pages'),
      '@configs': r('./src/app/configs'),
    },
  },
  test: {
    include: ['src/**/*.spec.ts'],
    // These specs instantiate Angular components (TestBed / transitive component
    // imports) which need the @angular/build:unit-test builder's JIT compiler —
    // a standalone vitest run can't compile them. They're covered by `ng test`
    // (the canonical runner, all green). Everything else is pure logic and runs
    // fine here for fast single-file iteration.
    exclude: [
      '**/node_modules/**',
      'src/app/pages/event-dashboard/event-dashboard.page.spec.ts',
      'src/app/shared/components/widget-host/widget-registry.spec.ts',
    ],
    environment: 'node',
  },
});
