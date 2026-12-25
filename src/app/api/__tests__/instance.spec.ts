import { describe, expect, it } from 'vitest';
import { instance } from '../instance';

describe('api instance', () => {
	it('passes a 401 to the caller without redirecting', async () => {
		const href = window.location.href;

		await expect(
			instance.get('https://webitel.example.com/api', {
				adapter: async (config) =>
					Promise.reject(
						Object.assign(new Error('Unauthorized'), {
							config,
							response: {
								status: 401,
							},
						}),
					),
			}),
		).rejects.toThrow('Unauthorized');

		expect(window.location.href).toBe(href);
	});
});
