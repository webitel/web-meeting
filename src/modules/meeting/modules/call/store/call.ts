import JsSIP from 'jssip';
import type { UA, WebSocketInterface } from 'jssip/lib/JsSIP';
import type { RTCSession } from 'jssip/lib/RTCSession';
import { defineStore, storeToRefs } from 'pinia';
import { computed, inject, markRaw, ref, watch } from 'vue';

import type { AppConfig } from '../../../../appConfig/types/AppConfig';
import { useAuthStore } from '../../../../auth/stores/auth';
import { UserMediaConstraintType } from '../../../../devices/enums/UserDeviceType';
import { useCameraStore } from '../../../../devices/modules/camera/stores/camera';
import { useMicrophoneStore } from '../../../../devices/modules/microphone/stores/microphone';
import { useSpeakerStore } from '../../../../devices/modules/speaker/stores/speaker';
import { forceSenderVideoHighQuality } from '../scripts/forceSenderVideoHighQuality';

/**
 * Session states for the call
 */
export enum SessionState {
	CONNECTING = 'CONNECTING',
	RINGING = 'RINGING',
	ACTIVE = 'ACTIVE',

	CANCELED = 'CANCELED', // cancellation until the call is accepted
	COMPLETED = 'COMPLETED', // successful call ending after conversation
	FAILED = 'FAILED', // an error occurred
}

/**
 * Meeting store for managing JsSIP user agent and call sessions
 */
export const useCallStore = defineStore('meeting/call', () => {
	const appConfig = inject<AppConfig>('$config') as AppConfig;
	JsSIP.debug.disable();

	const authStore = useAuthStore();
	const { xPortalDevice, meetingId, accessToken, callAccount } =
		storeToRefs(authStore);

	const microphoneStore = useMicrophoneStore();
	const {
		deviceStreamMainTrack: microphoneStreamTrack,
		deviceStream: microphoneDeviceStream,
	} = storeToRefs(microphoneStore);
	const {
		startSelectedDeviceStream: startMicrophoneStream,
		cleanup: cleanupMicrophone,
	} = microphoneStore;

	const cameraStore = useCameraStore();
	const {
		deviceStreamMainTrack: cameraStreamTrack,
		deviceStream: cameraDeviceStream,
	} = storeToRefs(cameraStore);
	const {
		startSelectedDeviceStream: startCameraStream,
		cleanup: cleanupCamera,
	} = cameraStore;

	const speakerStore = useSpeakerStore();
	const { selectedDeviceId: speakerDeviceId } = storeToRefs(speakerStore);

	// User Agent
	const userAgent = ref<UA | null>(null);

	const isStartingCall = ref(false);

	// Session
	const session = ref<RTCSession | null>(null);
	const sessionAudio = ref<HTMLAudioElement | null>(null);

	// Video streams
	const localVideoStream = ref<MediaStream | null>(null);
	const remoteVideoStream = ref<MediaStream | null>(null);
	const remoteVideoMuted = ref(false);
	const callOnHold = ref(false);

	const initCallWithMicrophone = ref<boolean>(true);
	const initCallWithVideo = ref<boolean>(true);

	// Session state
	const sessionState = ref<SessionState | null>(null);

	const wasManuallyHungUp = ref(false);

	const callMediaStream = ref<MediaStream | null>(null);

	const isSessionStateFinished = computed(
		() =>
			sessionState.value === SessionState.COMPLETED ||
			sessionState.value === SessionState.CANCELED ||
			sessionState.value === SessionState.FAILED,
	);

	const microphoneEnabled = computed(() => {
		// https://webitel.atlassian.net/browse/WTEL-8385
		if (
			[
				SessionState.ACTIVE,
				SessionState.RINGING,
			].includes(sessionState.value as SessionState)
		) {
			return !session.value?.isMuted().audio;
		}
		return initCallWithMicrophone.value;
	});

	const videoEnabled = computed(() => {
		// https://webitel.atlassian.net/browse/WTEL-8385
		if (
			[
				SessionState.ACTIVE,
				SessionState.RINGING,
			].includes(sessionState.value as SessionState)
		) {
			return !session.value?.isMuted().video;
		}
		return initCallWithVideo.value;
	});

	/**
	 * @author PolinaSukhorukova-webitel
	 *
	 * [WTEL-10391](https://webitel.atlassian.net/browse/WTEL-10391)
	 * Back camera must not be mirrored in the self-view, while the front camera
	 * stays mirrored. Mirror is kept on by default and turned off only when the
	 * active track explicitly reports the back camera (`environment`). Unknown or
	 * missing facingMode (some Android devices) falls back to mirrored, so nothing
	 * that currently works regresses.
	 */

	const isBackCamera = computed(() => {
		return cameraStreamTrack.value?.getSettings().facingMode === 'environment';
	});

	/**
	 * Initialize the JsSIP User Agent
	 */
	function startUserAgent(): Promise<void> {
		return new Promise((resolve, reject) => {
			try {
				// // Uncomment for debugging:
				// JsSIP.debug.enable('JsSIP:*');

				const socket: WebSocketInterface = new JsSIP.WebSocketInterface(
					appConfig.call.host,
				);

				const configuration = {
					sockets: [
						socket,
					],
					authorization_user: xPortalDevice.value,
					uri: `sip:${callAccount.value?.userId}@${callAccount.value?.realm}`,
					realm: callAccount.value?.realm,
					password: accessToken.value as string,
					register: false,
				};

				const ua = new JsSIP.UA(configuration);
				ua.start();

				/**
				 * @author: dlohvinov
				 *
				 * dont remove "markRaw" here!!
				 * coz najibnetsya
				 */
				userAgent.value = markRaw(ua);

				ua.on('connected', () => {
					console.log('JsSIP User Agent connected');
					resolve();
				});

				ua.on('disconnected', () => {
					console.warn('JsSIP User Agent disconnected');
					reject(new Error('Connection failed'));
				});

				ua.on('registrationFailed', (event) => {
					console.error('JsSIP registration failed:', event);
					reject(new Error('Registration failed'));
				});
			} catch (err) {
				console.error('Failed to start User Agent:', err);
				reject(err);
			}
		});
	}

	/**
	 * Close the JsSIP User Agent
	 */
	function closeUserAgent(): void {
		if (userAgent.value) {
			userAgent.value.stop();
			userAgent.value = null;
		}
	}

	function createCallMediaStream() {
		if (callMediaStream.value) {
			clearCallMediaStream();
		}

		const stream = new MediaStream();
		callMediaStream.value = stream;

		return stream;
	}

	function clearCallMediaStream() {
		if (callMediaStream.value) {
			callMediaStream.value.getTracks().forEach((track) => {
				track.stop();
			});
			callMediaStream.value = null;
		}
	}

	/**
	 * Initialize audio element for the session
	 */
	function initAudio(): void {
		if (!session.value || sessionAudio.value) return;

		const audio = new Audio();
		audio.autoplay = true;

		const stream = new MediaStream();
		const receivers = session.value.connection?.getReceivers();

		const audioTrack = receivers?.find(
			(receiver) => receiver.track?.kind === 'audio',
		)?.track;
		if (audioTrack) {
			stream.addTrack(audioTrack);
		}

		audio.srcObject = stream;
		sessionAudio.value = audio;
		changeSpeaker(speakerDeviceId.value as string);
	}

	/**
	 * Initialize video streams for the session
	 */
	function initVideo(): void {
		if (!session.value || localVideoStream.value) return;

		// Get local stream from senders
		const senders = session.value.connection?.getSenders();
		if (senders && !localVideoStream.value) {
			const localStream = new MediaStream();
			senders.forEach((sender) => {
				if (sender.track && sender.track.kind === 'video') {
					localStream.addTrack(sender.track);
					forceSenderVideoHighQuality(sender);
				}
			});
			localVideoStream.value = localStream;
		}
	}

	/**
	 * Close the current session
	 */
	function closeSession(): void {
		// Cleanup audio
		if (sessionAudio.value) {
			sessionAudio.value.srcObject = null;
			sessionAudio.value = null;
		}

		// Cleanup video streams
		if (localVideoStream.value) {
			localVideoStream.value.getTracks().forEach((track) => {
				track.stop();
			});
			localVideoStream.value = null;
		}
		if (remoteVideoStream.value) {
			remoteVideoStream.value.getTracks().forEach((track) => {
				track.stop();
			});
			remoteVideoStream.value = null;
		}

		// Reset state
		session.value = null;

		closeUserAgent();
	}

	/**
	 * Make a call to a specific target
	 */
	async function makeCall(options?: {
		withAudio?: boolean;
		withVideo?: boolean;
	}): Promise<void> {
		isStartingCall.value = true;

		const startWithAudio = options?.withAudio ?? initCallWithMicrophone.value;
		const startWithVideo = options?.withVideo ?? initCallWithVideo.value;

		try {
			sessionState.value = SessionState.CONNECTING;
			wasManuallyHungUp.value = false;

			// Start user agent if not already started
			if (!userAgent.value) {
				await startUserAgent();
			}

			createCallMediaStream();

			const deviceStreams = await Promise.allSettled([
				startCameraStream(),
				startMicrophoneStream(),
			]);
			const failedDeviceStream = deviceStreams.find(
				(result) => result.status === 'rejected',
			);
			if (failedDeviceStream) throw failedDeviceStream.reason;

			// values are "!" coz tracks should be initialized after startCameraStream() and startMicrophoneStream()
			callMediaStream.value?.addTrack(
				cameraStreamTrack.value as MediaStreamTrack,
			);
			callMediaStream.value?.addTrack(
				microphoneStreamTrack.value as MediaStreamTrack,
			);

			let isInitialMuteApplied = false;
			const applyInitialMute = () => {
				// apply initial video mute if requested
				if (!startWithVideo) {
					disableVideo();
				}

				// apply initial audio mute if requested
				if (!startWithAudio) {
					disableMicrophone();
				}
				isInitialMuteApplied = true;
			};

			const eventHandlers = {
				progress: () => {
					// Call is ringing
					console.log('1: Call progress (ringing)');

					initAudio();
					initVideo();

					/**
					 * @author: dlohvinov
					 * initial mute should be applied before call is confirmed,
					 * @see https://webitel.atlassian.net/browse/WTEL-8385
					 */
					applyInitialMute();
					sessionState.value = SessionState.RINGING;
				},

				confirmed: () => {
					// Call is confirmed (200 OK)
					console.log('2: Call confirmed');
					if (session.value && !isInitialMuteApplied) applyInitialMute();
					sessionState.value = SessionState.ACTIVE;

					if (!session.value) return;

					const receivers = session.value.connection?.getReceivers();

					sendInfo();

					if (receivers && !remoteVideoStream.value) {
						// Create remote video stream from received tracks
						const remoteStream = new MediaStream();
						receivers.forEach((receiver) => {
							if (receiver.track && receiver.track.kind === 'video') {
								remoteStream.addTrack(receiver.track);
							}
						});
						remoteVideoStream.value = remoteStream;
					}
				},
				failed: (event: unknown) => {
					console.error('Call failed:', event);
					sessionState.value = SessionState.FAILED;
					closeSession();
					clearCallMediaStream();
				},
				ended: (event: { originator: string }) => {
					console.log('Call ended');
					/**
					 * [Claude]
					 * [WTEL-10562](https://webitel.atlassian.net/browse/WTEL-10562)
					 * Call ended by the operator (remote) must be COMPLETED too,
					 * otherwise "join again" is shown for an already finished meeting.
					 */
					if (
						sessionState.value === SessionState.ACTIVE &&
						(wasManuallyHungUp.value || event.originator === 'remote')
					) {
						sessionState.value = SessionState.COMPLETED;
					} else sessionState.value = SessionState.CANCELED;
					closeSession();
					clearCallMediaStream();
				},
			};

			const callOptions = {
				eventHandlers,
				mediaStream: callMediaStream.value as MediaStream,
				extraHeaders: [
					`X-Webitel-Meeting: ${meetingId.value}`,
				],
				sessionTimersExpires: 120, // https://webitel.atlassian.net/browse/WTEL-8364
			};

			const rtcSession = userAgent.value?.call(
				appConfig.call.target,
				callOptions,
			);
			if (!rtcSession) {
				throw new Error('Failed to create RTC session');
			}
			session.value = rtcSession;
			rtcSession.on(
				'newInfo',
				(e: {
					originator: string;
					info: {
						contentType: string;
					};
					request: {
						body: string;
					};
				}) => {
					const localAnswerOrWrongContentType =
						e.originator !== 'remote' ||
						e.info.contentType !== 'application/json';
					if (localAnswerOrWrongContentType) return;

					try {
						const data = JSON.parse(e.request.body);
						if (typeof data.videoMuted === 'boolean') {
							remoteVideoMuted.value = data.videoMuted;
						}

						if (typeof data.hold === 'boolean') {
							callOnHold.value = data.hold;
						}
					} catch (err) {
						console.error('Failed to parse call info:', err);
					}
				},
			);
			if (import.meta.env.DEV) {
				(window as unknown as Record<string, unknown>).currentCallRTCSession =
					rtcSession; // For debugging
			}
		} catch (err) {
			console.error('Failed to make call:', err);
			sessionState.value = SessionState.FAILED;
			closeSession();
			clearCallMediaStream();
			cleanupCamera();
			cleanupMicrophone();
			throw err;
		} finally {
			isStartingCall.value = false;
		}
	}

	/**
	 * Hangup the current call
	 */
	function hangup(manual = true): void {
		wasManuallyHungUp.value = manual;
		if (session.value) {
			session.value.terminate();
		}
	}

	function sendInfo() {
		/**
		 * @author PolinaSukhorukova-webitel
		 *
		 * [WTEL-10452](https://webitel.atlassian.net/browse/WTEL-10452)
		 * jssip throws 'INVALID_STATE_ERROR: Invalid status' if INFO is sent before the session is ACTIVE
		 */
		if (sessionState.value !== SessionState.ACTIVE) return;

		const message = JSON.stringify({
			hold: false,
			audioMuted: !microphoneEnabled.value,
			videoMuted: !videoEnabled.value,
		});
		session.value?.sendInfo('application/json', message);
	}

	function enableMicrophone(): void {
		if (!session.value) {
			initCallWithMicrophone.value = true;
		} else {
			session.value?.unmute({
				audio: true,
			});
		}
	}

	function disableMicrophone(): void {
		if (!session.value) {
			initCallWithMicrophone.value = false;
		} else {
			session.value?.mute({
				audio: true,
			});
		}
	}

	function disableVideo(): void {
		if (!session.value) {
			initCallWithVideo.value = false;
		} else {
			session.value?.mute({
				video: true,
			});
			sendInfo();
		}
	}

	function enableVideo(): void {
		if (!session.value) {
			initCallWithVideo.value = true;
		} else {
			session.value?.unmute({
				video: true,
			});
			initVideo();
			sendInfo();
		}
	}

	/**
	 * Toggle mute state
	 */
	function toggleMute(): void {
		if (microphoneEnabled.value) {
			disableMicrophone();
		} else {
			enableMicrophone();
		}

		if (session.value) {
			sendInfo();
		}
	}

	/**
	 * Toggle video state
	 */
	function toggleVideo(): void {
		if (videoEnabled.value) {
			disableVideo();
		} else {
			enableVideo();
		}
	}

	/**
	 * Change microphone during active call
	 */
	function changeMicrophone(newStream: MediaStream) {
		/**
		 * @author: dlohvinov
		 *
		 * not sure if newStream param is needed,
		 * if stream track is used from device store
		 */
		return changeUserMediaDevice({
			stream: newStream,
			track: microphoneStreamTrack.value as MediaStreamTrack,
			constraint: UserMediaConstraintType.Audio,
		});
	}

	/**
	 * Change camera during active call
	 */
	function changeCamera(newStream: MediaStream) {
		/**
		 * @author: dlohvinov
		 *
		 * not sure if newStream param is needed,
		 * if stream track is used from device store
		 */
		return changeUserMediaDevice({
			stream: newStream,
			track: cameraStreamTrack.value as MediaStreamTrack,
			constraint: UserMediaConstraintType.Video,
		});
	}

	async function changeUserMediaDevice({
		stream: newStream,
		track: newTrack,
		constraint,
	}: {
		stream: MediaStream;
		track: MediaStreamTrack;
		constraint: UserMediaConstraintType;
	}) {
		// Find the sender in the peer connection
		const constraintSender = session.value?.connection
			.getSenders()
			.find((sender) => sender.track?.kind === constraint);

		if (!constraintSender) {
			throw new Error(`No ${constraint} sender found for call`);
		}

		const oldTrack = constraintSender.track;
		newTrack.enabled = oldTrack?.enabled ?? true; // preserve mute state while changing device track

		// Replace the old track with the new one
		await constraintSender.replaceTrack(newTrack);

		if (constraint === UserMediaConstraintType.Video) {
			// Update local video stream
			localVideoStream.value = newStream;
		}

		// Stop the old track
		oldTrack?.stop();
	}

	/**
	 * Change speaker (audio output)
	 */
	async function changeSpeaker(deviceId: string) {
		const audio = sessionAudio.value;
		if (!audio || typeof audio.setSinkId !== 'function' || !deviceId) {
			return;
		}

		console.info('Changing speaker to:', deviceId);
		// Use setSinkId to change the audio output device
		await audio.setSinkId(deviceId).finally(() => {
			console.info('Speaker changed to:', deviceId);
		});
	}

	function cleanup() {
		if (session.value) {
			hangup(false);
		}
		closeUserAgent();
	}

	// coz hangup ends server connection
	/**
	 * @author PolinaSukhorukova-webitel
	 *
	 * [WTEL-10451](https://webitel.atlassian.net/browse/WTEL-10451)
	 * iOS WebKit does not fire `beforeunload`, so refreshing the page during an
	 * outgoing call left it ringing on the operator side. `pagehide` fires
	 * reliably across engines and only on actual page teardown, unlike
	 * `visibilitychange`, which also fires on backgrounding an active call.
	 */
	window.addEventListener('pagehide', () => {
		hangup(false);
		closeUserAgent();
	});

	/**
	 * @author: dlohvinov
	 *
	 * Watch for stream change, coz its changed with deviceId, and call store needs stream, not deviceId
	 */
	watch(microphoneDeviceStream, async (newStream) => {
		if (
			newStream &&
			[
				SessionState.ACTIVE,
				SessionState.RINGING,
			].includes(sessionState.value as SessionState)
		) {
			changeMicrophone(newStream);
		}
	});

	/**
	 * @author: dlohvinov
	 *
	 * Watch for stream change, coz its changed with deviceId, and call store needs stream, not deviceId
	 */

	watch(cameraDeviceStream, (newStream) => {
		if (
			newStream &&
			[
				SessionState.ACTIVE,
				SessionState.RINGING,
			].includes(sessionState.value as SessionState)
		) {
			changeCamera(newStream);
		}
	});

	//  Watch for speaker changes and update active call
	watch(speakerDeviceId, (newDeviceId) => {
		if (
			newDeviceId &&
			[
				SessionState.ACTIVE,
				SessionState.RINGING,
			].includes(sessionState.value as SessionState)
		) {
			changeSpeaker(newDeviceId);
		}
	});

	return {
		// State
		userAgent,
		session,
		sessionAudio,
		localVideoStream,
		remoteVideoStream,
		remoteVideoMuted,
		callOnHold,
		sessionState,
		wasManuallyHungUp,
		microphoneEnabled,
		videoEnabled,
		isStartingCall,

		// Computed
		isSessionStateFinished,
		isBackCamera,

		// Actions
		startUserAgent,
		closeUserAgent,
		makeCall,
		hangup,
		enableMicrophone,
		disableMicrophone,
		disableVideo,
		enableVideo,
		toggleMute,
		toggleVideo,
		changeMicrophone,
		changeCamera,
		changeSpeaker,
		cleanup,
	};
});
