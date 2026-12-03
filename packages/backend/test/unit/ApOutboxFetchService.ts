/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { ApOutboxFetchService } from '@/core/activitypub/models/ApOutboxFetchService.js';
import type { MiNote } from '@/models/Note.js';
import type { MiRemoteUser } from '@/models/User.js';

const outboxUrl = 'https://remote.example/outbox';
const actorUri = 'https://remote.example/users/alice';

function createService(params: {
	orderedItems: unknown[];
	createNote: ReturnType<typeof vi.fn>;
	fetchNote: ReturnType<typeof vi.fn>;
	noteCreate: ReturnType<typeof vi.fn>;
}) {
	const user = {
		id: 'user-id',
		host: 'remote.example',
		uri: actorUri,
		outbox: outboxUrl,
	} as unknown as MiRemoteUser;

	const logger = { info: vi.fn(), succ: vi.fn(), error: vi.fn(), debug: vi.fn() };
	const noteEntityService = { isVisibleForMe: vi.fn(async () => true) };
	const resolver = {
		resolveOrderedCollection: vi.fn(async () => ({ first: `${outboxUrl}?page=1` })),
		resolveOrderedCollectionPage: vi.fn(async () => ({
			partOf: outboxUrl,
			orderedItems: params.orderedItems,
			next: null,
		})),
	};

	const service: ApOutboxFetchService = Object.assign(Object.create(ApOutboxFetchService.prototype), {
		usersRepository: { findOneBy: vi.fn(async () => user) },
		redisClient: {
			get: vi.fn(async () => null),
			set: vi.fn(async () => 'OK'),
			del: vi.fn(async () => 1),
		},
		metaService: { fetch: vi.fn(async () => ({ blockedHosts: [] })) },
		utilityService: {
			isBlockedHost: vi.fn(() => false),
			toPuny: vi.fn((hostname: string) => hostname),
		},
		apResolverService: { createResolver: vi.fn(async () => resolver) },
		apNoteService: { fetchNote: params.fetchNote, createNote: params.createNote },
		apAudienceService: { parseAudience: vi.fn(async () => ({ visibility: 'public', visibleUsers: [] })) },
		idService: { parse: vi.fn(() => ({ date: new Date(0) })) },
		noteEntityService,
		noteCreateService: { create: params.noteCreate },
		logger,
	});

	return { service, user, logger, noteEntityService };
}

describe('ApOutboxFetchService', () => {
	test('Announce: localOnly note from local host is not created', async () => {
		const noteUrl = 'https://other.example/notes/1';
		const renote = {
			id: 'renote-id',
			userHost: null,
			localOnly: true,
		} as unknown as MiNote;
		const fetchNote = vi.fn(async (value: unknown) => value === noteUrl ? renote : null);
		const createNote = vi.fn(async () => renote);
		const noteCreate = vi.fn(async () => ({ id: 'created-note' }));

		const { service, user, logger, noteEntityService } = createService({
			orderedItems: [{
				id: 'https://remote.example/announce/1',
				type: 'Announce',
				actor: actorUri,
				object: noteUrl,
				published: '2024-01-01T00:00:00.000Z',
			}],
			createNote,
			fetchNote,
			noteCreate,
		});

		await service.fetchOutbox(user.id);

		expect(noteCreate).not.toHaveBeenCalled();
		expect(noteEntityService.isVisibleForMe).not.toHaveBeenCalled();
		expect(logger.info).toHaveBeenCalledWith('skip: invalid actor for this activity');
	});

	test('Announce: third-party note is renoted without binding the actor', async () => {
		const noteUrl = 'https://other.example/notes/3';
		const renote = {
			id: 'renote-id-3',
			userHost: null,
			localOnly: false,
		} as unknown as MiNote;
		const fetchNote = vi.fn(async () => null);
		const createNote = vi.fn(async () => renote);
		const noteCreate = vi.fn(async () => ({ id: 'created-note' }));

		const { service, user } = createService({
			orderedItems: [{
				id: 'https://remote.example/announce/3',
				type: 'Announce',
				actor: actorUri,
				object: noteUrl,
				published: '2024-01-01T00:00:00.000Z',
			}],
			createNote,
			fetchNote,
			noteCreate,
		});

		await service.fetchOutbox(user.id);

		// Announce は第三者のノートを取得するため、帰属先を Outbox 所有者に束縛しない
		expect(createNote).toHaveBeenCalledWith(noteUrl, undefined, undefined, true);
		expect(noteCreate).toHaveBeenCalledTimes(1);
		expect(noteCreate).toHaveBeenCalledWith(user, expect.objectContaining({ renote }), true);
	});

	test('Create: createNote is bound to the outbox owner', async () => {
		const note = {
			id: 'https://remote.example/notes/2',
			type: 'Note',
			attributedTo: actorUri,
		};
		const fetchNote = vi.fn(async () => null);
		const createNote = vi.fn(async () => ({ id: 'created-note' }));
		const noteCreate = vi.fn(async () => ({ id: 'created-note' }));

		const { service, user } = createService({
			orderedItems: [{
				id: 'https://remote.example/notes/2/activity',
				type: 'Create',
				actor: actorUri,
				object: note,
			}],
			createNote,
			fetchNote,
			noteCreate,
		});

		await service.fetchOutbox(user.id);

		expect(createNote).toHaveBeenCalledTimes(1);
		expect(createNote).toHaveBeenCalledWith(note, user, undefined, true);
	});
});
