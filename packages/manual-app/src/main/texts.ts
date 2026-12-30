/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/** The texts of the main process: messages to the chats, names of files, notifications. */

import i18next from 'i18next';
import type { Translate } from '@process/services/memory/manual/confirmation';
import { resourcesOf } from '../locales';
import { APP_LANGUAGES, type AppLanguage } from '../shared/types';

const texts = i18next.createInstance();

export async function startTexts(language: AppLanguage): Promise<void> {
  await texts.init({
    lng: language,
    fallbackLng: 'en-US',
    resources: Object.fromEntries(APP_LANGUAGES.map((entry) => [entry, { translation: resourcesOf(entry) }])),
    interpolation: { escapeValue: false },
  });
}
export const speak = async (language: AppLanguage): Promise<void> => void (await texts.changeLanguage(language));
export const translate: Translate = (key, values) => texts.t(key, values ?? {});
