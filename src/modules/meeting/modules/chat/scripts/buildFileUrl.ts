import type { AuthData } from '../types/chat';

const ALLOWED_PROTOCOLS = [
	'https:',
	'http:',
];

export function buildFileUrl(
	fileUrl: string,
	filesEndpointUrl: string,
	authData: AuthData | null,
): string {
	if (!fileUrl) return '';

	let url: URL;
	let endpoint: URL;
	try {
		endpoint = new URL(filesEndpointUrl, window.location.origin);
		url = new URL(fileUrl, endpoint);
	} catch {
		return '';
	}

	if (
		!ALLOWED_PROTOCOLS.includes(url.protocol) ||
		url.origin !== endpoint.origin
	) {
		return '';
	}

	for (const [key, value] of Object.entries(authData ?? {})) {
		url.searchParams.set(key.toLowerCase(), value);
	}

	return url.toString();
}
