import { expect, test } from 'bun:test';
import { type TextModel, TextModelError } from '@standcast/core';
import { getLlmSettings, upsertLlmSettings } from '@standcast/db';
import { db } from '../../../db/test/setup';
import { createTextModelFor } from '../../src';
import { INST, seedOrg } from './fakes';

const key = new Uint8Array(32).fill(7);
const NOW = new Date('2026-11-20T12:00:00.000Z');
const request = { system: 's', user: 'u' };

const save = (apiKey: string) =>
  upsertLlmSettings(
    db,
    { installationId: INST, provider: 'deepseek', model: 'deepseek-chat', apiKey },
    key,
  );

function factory(answer: (apiKey: string) => string) {
  const calls: { key: string; model: string }[] = [];
  const forInstallation = createTextModelFor(
    { db, encryptionKey: key, now: () => NOW },
    {
      deepseek: (apiKey, model): TextModel => {
        calls.push({ key: apiKey, model });
        return { completeJson: async () => answer(apiKey) };
      },
    },
  );
  return { calls, forInstallation };
}

const rejectBad = (apiKey: string) => {
  if (apiKey === 'sk-bad') throw new TextModelError('rejected_key', 'k');
  return '{}';
};

test('factory returns null without settings or after rejection, else the provider model with the decrypted key', async () => {
  await seedOrg();
  const { calls, forInstallation } = factory(rejectBad);
  expect(await forInstallation(INST)).toBeNull();
  await save('sk-bad');
  const model = await forInstallation(INST);
  expect(calls).toEqual([{ key: 'sk-bad', model: 'deepseek-chat' }]);
  await expect(model?.completeJson(request) ?? Promise.resolve()).rejects.toThrow(TextModelError);
  expect((await getLlmSettings(db, INST))?.rejectedAt).toEqual(NOW);
  expect(await forInstallation(INST)).toBeNull();
});

test('a rejection does not mark a key saved after the model was built', async () => {
  await seedOrg();
  const { forInstallation } = factory(rejectBad);
  await save('sk-bad');
  const stale = await forInstallation(INST);
  await save('sk-good');
  await expect(stale?.completeJson(request) ?? Promise.resolve()).rejects.toThrow(TextModelError);
  expect((await getLlmSettings(db, INST))?.rejectedAt).toBeNull();
  expect(await (await forInstallation(INST))?.completeJson(request)).toBe('{}');
});
