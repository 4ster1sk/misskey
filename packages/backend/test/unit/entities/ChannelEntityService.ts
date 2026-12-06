/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

process.env.NODE_ENV = 'test';

import * as assert from 'assert';

import { beforeEach, describe, expect, test } from 'vitest';
import { mock } from 'vitest-mock-extended';
import { In } from 'typeorm';
import type { Config } from '@/config.js';
import type { MiChannel, MiDriveFile, MiMeta } from '@/models/_.js';
import { ChannelEntityService } from '@/core/entities/ChannelEntityService.js';
import type { ChannelFavoritesRepository, ChannelFollowingsRepository, ChannelMutingRepository, ChannelsRepository, DriveFilesRepository, MiChannel, MiNote, NotesRepository } from '@/models/_.js';
import type { DriveFileEntityService } from '@/core/entities/DriveFileEntityService.js';
import type { NoteEntityService } from '@/core/entities/NoteEntityService.js';
import type { IdService } from '@/core/IdService.js';
import { genAidx } from '@/misc/id/aidx.js';


function createService(
	configOverrides: Partial<Config> = {},
	metaOverrides: Partial<MiMeta> = {},
): ChannelEntityService {
	const config = {
		id: 'aidx',
		url: 'https://example.com',
		mediaProxy: 'https://proxy.example.com',
		externalMediaProxyEnabled: false,
		...configOverrides,
	} as Config;
	const driveFileEntityService = new DriveFileEntityService(
		config,
		{
			proxyRemoteFiles: true,
			...metaOverrides,
		} as MiMeta,
		{} as any,
		{} as any,
		{} as any,
		{} as any,
		{} as any,
		{} as any,
	);
	return new ChannelEntityService(
		{} as any,
		{} as any,
		{} as any,
		{} as any,
		{} as any,
		{} as any,
		{} as any,
		driveFileEntityService,
		new IdService(config),
	);
}

function channel(overrides: Partial<MiChannel> = {}): MiChannel {
	return {
		id: genAidx(Date.now()),
		lastNotedAt: null,
		userId: null,
		name: 'channel',
		description: null,
		bannerId: 'banner',
		pinnedNoteIds: [],
		color: '#000000',
		isArchived: false,
		usersCount: 0,
		notesCount: 0,
		isSensitive: false,
		allowRenoteToExternal: true,
		...overrides,
	} as MiChannel;
}

function bannerFile(overrides: Partial<MiDriveFile> = {}): MiDriveFile {
	return {
		id: 'banner',
		url: 'https://example.com/files/raw',
		webpublicUrl: null,
		uri: null,
		userHost: null,
		isLink: false,
		storedInternal: true,
		webpublicAccessKey: null,
		...overrides,
	} as MiDriveFile;
}

async function packBannerUrl(service: ChannelEntityService, src: MiChannel, file: MiDriveFile): Promise<string | null> {
	const packed = await service.pack(src, null, false, { bannerFiles: new Map([[file.id, file]]) });
	return packed.bannerUrl;
}

function assertProxied(actual: string | null, rawUrl: string): void {
	assert.ok(actual, 'URLが返される');
	const result = new URL(actual);
	assert.strictEqual(`${result.origin}${result.pathname}`, 'https://proxy.example.com/image.webp');
	assert.strictEqual(result.searchParams.get('url'), rawUrl);
}

describe('ChannelEntityService', () => {
	describe('bannerUrlのメディアプロキシ付与', () => {
		test('チャンネルのバナーはproxyRemoteFiles=trueならプロキシする', async () => {
			const service = createService({}, { proxyRemoteFiles: true });
			assertProxied(await packBannerUrl(service, channel(), bannerFile()), 'https://example.com/files/raw');
		});

		test('チャンネルのバナーはproxyRemoteFiles=falseなら元のURLを返す', async () => {
			const service = createService({}, { proxyRemoteFiles: false });
			assert.strictEqual(await packBannerUrl(service, channel(), bannerFile()), 'https://example.com/files/raw');
		});

		test('チャンネルのバナーは外部メディアプロキシが有効ならproxyRemoteFiles=falseでもプロキシする', async () => {
			const service = createService({ externalMediaProxyEnabled: true }, { proxyRemoteFiles: false });
			assertProxied(await packBannerUrl(service, channel(), bannerFile()), 'https://example.com/files/raw');
		});

		test('チャンネルのバナーはwebpublicUrlがあればそれをプロキシする', async () => {
			const service = createService();
			const file = bannerFile({ webpublicUrl: 'https://example.com/files/public' });
			assertProxied(await packBannerUrl(service, channel(), file), 'https://example.com/files/public');
		});

		test('バナー未設定ならnullを返す', async () => {
			const service = createService();
			const packed = await service.pack(channel({ bannerId: null }), null);
			assert.strictEqual(packed.bannerUrl, null);
		});
	});
});

describe('ChannelEntityService pinned notes', () => {
	const pinIds = Array.from({ length: 50 }, (_, i) => `note${i}`);
	const channel = mock<MiChannel>({ id: 'channel1', bannerId: null, lastNotedAt: null, pinnedNoteIds: [...pinIds, 'extra'] });
	const firstNote = mock<MiNote>({ id: pinIds[0] });
	const lastNote = mock<MiNote>({ id: pinIds[49] });

	let notes: ReturnType<typeof mock<NotesRepository>>;
	let noteEntities: ReturnType<typeof mock<NoteEntityService>>;
	let service: ChannelEntityService;

	beforeEach(() => {
		notes = mock<NotesRepository>();
		notes.findBy.mockResolvedValue([lastNote, firstNote]);
		notes.find.mockResolvedValue([lastNote, firstNote]);

		noteEntities = mock<NoteEntityService>();
		type PackedNote = Awaited<ReturnType<NoteEntityService['packMany']>>[number];
		noteEntities.packMany.mockImplementation(async entries => entries.map(note => mock<PackedNote>({ id: note.id })));

		const channels = mock<ChannelsRepository>();
		channels.find.mockResolvedValue([]);
		const driveFiles = mock<DriveFilesRepository>();
		driveFiles.findBy.mockResolvedValue([]);
		const ids = mock<IdService>();
		ids.parse.mockReturnValue({ date: new Date(0) });

		service = new ChannelEntityService(
			channels, mock<ChannelFollowingsRepository>(), mock<ChannelFavoritesRepository>(),
			mock<ChannelMutingRepository>(), notes, driveFiles, noteEntities, mock<DriveFileEntityService>(), ids,
		);
	});

	test('queries and returns only the allowed prefix of stored pins', async () => {
		const result = await service.pack(channel, null, true);

		expect(notes.findBy).toHaveBeenCalledWith({ id: In(pinIds) });
		expect(result.pinnedNoteIds).toEqual(pinIds);
		expect(result.pinnedNotes?.map(note => note.id)).toEqual([firstNote.id, lastNote.id]);
	});

	test('bounds detailed batch loading and keeps the first occurrence of each pin', async () => {
		const duplicatePins = mock<MiChannel>({ id: 'channel2', bannerId: null, lastNotedAt: null, pinnedNoteIds: [lastNote.id, firstNote.id, lastNote.id] });
		const [result, duplicateResult] = await service.packMany([channel, duplicatePins], null, true);

		expect(notes.find).toHaveBeenCalledWith({ where: { id: In(pinIds) } });
		expect(result.pinnedNotes?.map(note => note.id)).toEqual([firstNote.id, lastNote.id]);
		expect(duplicateResult.pinnedNoteIds).toEqual([lastNote.id, firstNote.id]);
		expect(duplicateResult.pinnedNotes?.map(note => note.id)).toEqual([lastNote.id, firstNote.id]);
	});

	test('skips fetching pins for summaries', async () => {
		const result = await service.pack(channel);
		const [batchResult] = await service.packMany([channel]);

		expect(notes.findBy).not.toHaveBeenCalled();
		expect(notes.find).not.toHaveBeenCalled();
		expect(noteEntities.packMany).not.toHaveBeenCalled();
		expect(result.pinnedNoteIds).toEqual(pinIds);
		expect(batchResult.pinnedNoteIds).toEqual(pinIds);
		expect(result.pinnedNotes).toBeUndefined();
		expect(batchResult.pinnedNotes).toBeUndefined();
	});
});
