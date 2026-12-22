import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from 'vue';

const mocks = vi.hoisted(() => ({
	meetingId: '',
	postPortalToken: vi.fn(),
}));

vi.mock('vue-router', () => ({
	useRoute: () => ({
		params: {
			meetingId: mocks.meetingId,
		},
	}),
}));

vi.mock('../../api/portal', () => ({
	PortalAPI: {
		postPortalToken: mocks.postPortalToken,
	},
}));

import { useAuthStore } from '../auth';

const createStore = () => {
	const app = createApp({});
	const pinia = createPinia();
	app.use(pinia);
	app.provide('$config', {
		token: {},
	});
	setActivePinia(pinia);
	return app.runWithContext(() => useAuthStore());
};

describe('auth store meeting id', () => {
	beforeEach(() => {
		mocks.postPortalToken.mockReset();
		mocks.postPortalToken.mockResolvedValue({
			accessToken: 'access',
		});
	});

	it.each([
		'abc\r\nX:1',
		'abc\n',
		'abc\u0000',
		'abc\u007f',
	])('rejects control characters in %j', async (meetingId) => {
		mocks.meetingId = meetingId;
		const store = createStore();

		await store.initialize();

		expect(store.isInvalidLink).toBe(true);
		expect(mocks.postPortalToken).not.toHaveBeenCalled();
	});

	it('requests a token for a regular id', async () => {
		mocks.meetingId = 'abc-123';
		const store = createStore();

		await store.initialize();

		expect(store.isInvalidLink).toBe(false);
		expect(store.accessToken).toBe('access');
	});
});
