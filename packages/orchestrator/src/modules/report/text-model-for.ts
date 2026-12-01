import { type LlmProvider, type TextModel, TextModelError } from '@standcast/core';
import { getLlmApiKey, getLlmSettings, markLlmKeyRejected } from '@standcast/db';
import type { Deps } from '../../deps';

export type TextModelFactories = Record<LlmProvider, (apiKey: string, model: string) => TextModel>;

export type TextModelFor = (installationId: number) => Promise<TextModel | null>;

export function createTextModelFor(
  deps: Pick<Deps, 'db' | 'encryptionKey' | 'now'>,
  factories: TextModelFactories,
): TextModelFor {
  return async (installationId) => {
    const settings = await getLlmSettings(deps.db, installationId);
    if (!settings || settings.rejectedAt) return null;
    const stored = await getLlmApiKey(deps.db, installationId, deps.encryptionKey);
    if (!stored) return null;
    const model = factories[settings.provider](stored.apiKey, settings.model);
    return {
      async completeJson(request) {
        try {
          return await model.completeJson(request);
        } catch (error) {
          if (error instanceof TextModelError && error.code === 'rejected_key') {
            await markLlmKeyRejected(deps.db, installationId, deps.now(), stored.keyCiphertext);
          }
          throw error;
        }
      },
    };
  };
}
