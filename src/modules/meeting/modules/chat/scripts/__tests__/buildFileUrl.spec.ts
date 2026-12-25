import { describe, expect, it } from 'vitest';
import { buildFileUrl } from '../buildFileUrl';

const endpoint = 'https://webitel.example.com/api/portal/file';
const authData = {
	'X-Portal-Access': 'access',
	'X-Portal-Device': 'device',
	'X-Portal-Client': 'client',
};
const query =
	'x-portal-access=access&x-portal-device=device&x-portal-client=client';

describe('buildFileUrl', () => {
	it('adds credentials to a URL of the files origin', () => {
		expect(
			buildFileUrl(
				'https://webitel.example.com/portal/files/1',
				endpoint,
				authData,
			),
		).toBe(`https://webitel.example.com/portal/files/1?${query}`);
	});

	it('resolves a relative path against the files origin', () => {
		expect(buildFileUrl('/portal/files/1', endpoint, authData)).toBe(
			`https://webitel.example.com/portal/files/1?${query}`,
		);
	});

	it('keeps the existing query', () => {
		expect(buildFileUrl('/portal/files/1?size=s', endpoint, authData)).toBe(
			`https://webitel.example.com/portal/files/1?size=s&${query}`,
		);
	});

	it.each([
		'https://other.example.com/x.png',
		'https://webitel.example.com.other.com/x.png',
		'https://webitel.example.com@other.com/x.png',
		'https://webitel.example.com:8443/x.png',
		'//other.example.com/x.png',
		'http://webitel.example.com/portal/files/1',
		'javascript:void(0)',
		'data:image/png;base64,AAAA',
		'blob:https://webitel.example.com/1',
		'ftp://webitel.example.com/x.png',
		'',
	])('drops %s', (fileUrl) => {
		expect(buildFileUrl(fileUrl, endpoint, authData)).toBe('');
	});

	it('allows http only when the files endpoint itself uses http', () => {
		expect(
			buildFileUrl('/portal/files/1', 'http://localhost:8080/file', authData),
		).toBe(`http://localhost:8080/portal/files/1?${query}`);
	});

	it('resolves a relative files endpoint against the page origin', () => {
		expect(buildFileUrl('/portal/files/1', '/api/portal/file', authData)).toBe(
			`${window.location.origin}/portal/files/1?${query}`,
		);
	});

	it('returns an own URL without credentials before authorization', () => {
		expect(buildFileUrl('/portal/files/1', endpoint, null)).toBe(
			'https://webitel.example.com/portal/files/1',
		);
	});
});
