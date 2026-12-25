import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, nextTick, type Ref } from 'vue';

const mocks = vi.hoisted(() => ({
	controllers: [] as {
		isConnected: Ref<boolean>;
		onMessage: ReturnType<typeof vi.fn>;
		open: ReturnType<typeof vi.fn>;
		close: ReturnType<typeof vi.fn>;
	}[],
	initialize: vi.fn(),
}));

vi.mock('../../composables/useChatWebSocket.ts', async () => {
	const { ref } = await import('vue');
	return {
		useChatWebSocket: () => {
			const isConnected = ref(false);
			const controller = {
				isConnected,
				onMessage: vi.fn(),
				open: vi.fn(),
				close: vi.fn(() => {
					isConnected.value = false;
				}),
				sendMessage: vi.fn(() => true),
			};
			mocks.controllers.push(controller);
			return controller;
		},
	};
});

vi.mock('../../../../../auth/stores/auth', async () => {
	const { defineStore } = await import('pinia');
	const { ref } = await import('vue');
	return {
		useAuthStore: defineStore('auth', () => ({
			xPortalDevice: ref('device'),
			accessToken: ref('access'),
			initialize: mocks.initialize,
		})),
	};
});

import { useChatStore } from '../chat';

const createStore = () => {
	const app = createApp({});
	const pinia = createPinia();
	app.use(pinia);
	app.provide('$config', {
		token: {
			appToken: 'client',
		},
		chat: {
			host: 'wss://webitel.example.com',
			filesEndpointUrl: 'https://webitel.example.com/api/portal/file',
		},
	});
	setActivePinia(pinia);
	return useChatStore();
};

const firstController = () =>
	mocks.controllers[0] as (typeof mocks.controllers)[number];

const open = async () => {
	const controller = firstController();
	controller.isConnected.value = true;
	await nextTick();
	return controller;
};

describe('chat store connection', () => {
	beforeEach(() => {
		mocks.controllers.length = 0;
		mocks.initialize.mockReset();
	});

	it('subscribes once per socket', () => {
		const store = createStore();

		store.connect();
		store.connect();

		expect(mocks.controllers).toHaveLength(1);
		expect(firstController().onMessage).toHaveBeenCalledTimes(1);
	});

	it('closes the socket without reconnecting on disconnect', async () => {
		const store = createStore();
		store.connect();
		const controller = await open();

		store.disconnect();
		await nextTick();

		expect(controller.close).toHaveBeenCalled();
		expect(mocks.initialize).not.toHaveBeenCalled();
		expect(mocks.controllers).toHaveLength(1);
	});

	it('reconnects when the socket drops', async () => {
		mocks.initialize.mockResolvedValue(undefined);
		const store = createStore();
		store.connect();
		const controller = await open();

		controller.isConnected.value = false;

		await vi.waitFor(() => expect(mocks.controllers).toHaveLength(2));
		expect(mocks.initialize).toHaveBeenCalledTimes(1);
	});

	it('does not reopen when disconnected during a reconnect', async () => {
		let finishInitialize = () => {};
		mocks.initialize.mockReturnValue(
			new Promise<void>((resolve) => {
				finishInitialize = resolve;
			}),
		);
		const store = createStore();
		store.connect();
		const controller = await open();
		controller.isConnected.value = false;
		await nextTick();

		store.disconnect();
		finishInitialize();
		await new Promise((resolve) => setTimeout(resolve));

		expect(mocks.controllers).toHaveLength(1);
	});
});
