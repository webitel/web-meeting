import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

// vite.config exports a callback (uses loadEnv(mode)), so resolve it with the
// current config env before merging — mergeConfig cannot merge a callback.
export default defineConfig((configEnv) =>
	mergeConfig(
		viteConfig(configEnv),
		defineConfig({
			test: {
				environment: 'jsdom',
				exclude: [
					...configDefaults.exclude,
					'e2e/**',
				],
				root: fileURLToPath(new URL('./', import.meta.url)),
				passWithNoTests: true,
				coverage: {
					// without `include` Vitest only reports files imported by tests,
					// so untested files would be invisible instead of 0%
					include: [
						'src/**/*.{js,ts,vue}',
					],
					exclude: [
						'**/*.d.ts',
						'**/*.{test,spec,config}.*',
						'**/{__tests__,tests,test,e2e,gen,gen-wire,locale}/**',
					],
				},
			},
		}),
	),
);
