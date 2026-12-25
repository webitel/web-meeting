import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, ref } from 'vue';

const mocks = vi.hoisted(() => ({
	uaHandlers: new Map<string, (event?: unknown) => void>(),
	sessionHandlers: new Map<string, (event: unknown) => void>(),
	callOptions: null as null | {
		eventHandlers: Record<'progress' | 'confirmed', () => void>;
	},
	muted: {
		audio: false,
		video: false,
	},
	uaStop: vi.fn(),
	cameraCleanup: vi.fn(),
	microphoneCleanup: vi.fn(),
	startMicrophone: vi.fn(),
}));

vi.mock('jssip', () => {
	class UA {
		start() {}
		stop() {
			mocks.uaStop();
		}
		on(name: string, handler: (event?: unknown) => void) {
			mocks.uaHandlers.set(name, handler);
		}
		call(_target: string, options: typeof mocks.callOptions) {
			mocks.callOptions = options;
			return {
				on: (name: string, handler: (event: unknown) => void) => {
					mocks.sessionHandlers.set(name, handler);
				},
				mute: (kinds: { audio?: boolean; video?: boolean }) => {
					Object.assign(mocks.muted, kinds);
				},
				unmute: (kinds: { audio?: boolean; video?: boolean }) => {
					if (kinds.audio) mocks.muted.audio = false;
					if (kinds.video) mocks.muted.video = false;
				},
				isMuted: () => mocks.muted,
				sendInfo: vi.fn(),
				terminate: vi.fn(),
			};
		}
	}
	return {
		default: {
			UA,
			WebSocketInterface: class {},
			debug: {
				disable() {},
			},
		},
	};
});

vi.mock('../../../../../auth/stores/auth', async () => {
	const { defineStore } = await import('pinia');
	const { ref } = await import('vue');
	return {
		useAuthStore: defineStore('auth', () => ({
			xPortalDevice: ref('device'),
			meetingId: ref('meeting'),
			accessToken: ref('access'),
			callAccount: ref({
				userId: 'user',
				realm: 'realm',
			}),
		})),
	};
});

async function deviceStore(
	name: string,
	start: () => Promise<unknown>,
	cleanup: () => void,
) {
	const { defineStore } = await import('pinia');
	return defineStore(name, () => ({
		deviceStream: ref(null),
		deviceStreamMainTrack: ref({
			getSettings: () => ({}),
		}),
		startSelectedDeviceStream: start,
		cleanup,
	}));
}

vi.mock('../../../../../devices/modules/camera/stores/camera', async () => ({
	useCameraStore: await deviceStore(
		'camera',
		async () => null,
		mocks.cameraCleanup,
	),
}));
vi.mock(
	'../../../../../devices/modules/microphone/stores/microphone',
	async () => ({
		useMicrophoneStore: await deviceStore(
			'microphone',
			mocks.startMicrophone,
			mocks.microphoneCleanup,
		),
	}),
);
vi.mock('../../../../../devices/modules/speaker/stores/speaker', async () => {
	const { defineStore } = await import('pinia');
	return {
		useSpeakerStore: defineStore('speaker', () => ({
			selectedDeviceId: ref(''),
		})),
	};
});

import { SessionState, useCallStore } from '../call';

const createStore = () => {
	const app = createApp({});
	const pinia = createPinia();
	app.use(pinia);
	app.provide('$config', {
		call: {
			host: 'wss://webitel.example.com',
			target: 'service',
		},
	});
	setActivePinia(pinia);
	return useCallStore();
};

const connect = async () => {
	await vi.waitFor(() => expect(mocks.uaHandlers.has('connected')).toBe(true));
	mocks.uaHandlers.get('connected')?.();
};

const startCall = async (options: { withVideo: boolean }) => {
	const store = createStore();
	const call = store.makeCall(options);
	await connect();
	await call;
	return store;
};

describe('call store', () => {
	beforeEach(() => {
		mocks.uaHandlers.clear();
		mocks.sessionHandlers.clear();
		mocks.callOptions = null;
		mocks.muted.audio = false;
		mocks.muted.video = false;
		mocks.startMicrophone.mockResolvedValue(null);
		vi.stubGlobal(
			'MediaStream',
			class {
				addTrack() {}
				getTracks() {
					return [];
				}
			},
		);
		vi.spyOn(console, 'log').mockImplementation(() => {});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.clearAllMocks();
	});

	it('mutes video on confirmed when progress did not fire', async () => {
		await startCall({
			withVideo: false,
		});

		mocks.callOptions?.eventHandlers.confirmed();

		expect(mocks.muted.video).toBe(true);
	});

	it('does not override a toggle made while ringing', async () => {
		const store = await startCall({
			withVideo: false,
		});

		mocks.callOptions?.eventHandlers.progress();
		store.enableVideo();
		mocks.callOptions?.eventHandlers.confirmed();

		expect(mocks.muted.video).toBe(false);
	});

	it('keeps microphone and camera off when turned off while connecting', async () => {
		const store = createStore();
		const call = store.makeCall();

		store.toggleMute();
		store.toggleVideo();
		await connect();
		await call;
		mocks.callOptions?.eventHandlers.confirmed();

		expect(mocks.muted).toEqual({
			audio: true,
			video: true,
		});
	});

	it('keeps microphone and camera on when turned on while connecting', async () => {
		const store = createStore();
		store.disableMicrophone();
		store.disableVideo();
		const call = store.makeCall();

		store.toggleMute();
		store.toggleVideo();
		await connect();
		await call;
		mocks.callOptions?.eventHandlers.progress();
		mocks.callOptions?.eventHandlers.confirmed();

		expect(mocks.muted).toEqual({
			audio: false,
			video: false,
		});
	});

	it('releases devices and the user agent when joining fails', async () => {
		const error = new Error('No microphone');
		mocks.startMicrophone.mockRejectedValue(error);
		const store = createStore();

		const call = store.makeCall();
		const result = expect(call).rejects.toBe(error);
		await connect();
		await result;

		expect(mocks.cameraCleanup).toHaveBeenCalled();
		expect(mocks.microphoneCleanup).toHaveBeenCalled();
		expect(mocks.uaStop).toHaveBeenCalled();
		expect(store.sessionState).toBe(SessionState.FAILED);
	});

	it('rejects when the socket disconnects', async () => {
		const store = createStore();

		const call = store.makeCall();
		const result = expect(call).rejects.toThrow('Connection failed');
		await vi.waitFor(() =>
			expect(mocks.uaHandlers.has('disconnected')).toBe(true),
		);
		mocks.uaHandlers.get('disconnected')?.();
		await result;

		expect(store.isStartingCall).toBe(false);
		expect(mocks.uaStop).toHaveBeenCalled();
	});

	it('adds one pagehide listener per store', async () => {
		const addEventListener = vi.spyOn(window, 'addEventListener');

		await startCall({
			withVideo: true,
		});

		expect(
			addEventListener.mock.calls.filter(([name]) => name === 'pagehide'),
		).toHaveLength(1);
	});

	it('ignores a call info body that is not JSON', async () => {
		await startCall({
			withVideo: true,
		});

		expect(() =>
			mocks.sessionHandlers.get('newInfo')?.({
				originator: 'remote',
				info: {
					contentType: 'application/json',
				},
				request: {
					body: '{',
				},
			}),
		).not.toThrow();
	});
});
