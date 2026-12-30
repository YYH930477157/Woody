/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { resourcesOf } from '../locales';
import { APP_LANGUAGES, type AppLanguage } from '../shared/types';

/** The page names the window, which has to be told from Woody's on the taskbar. */
function tellPage(language: AppLanguage): void {
  document.documentElement.lang = language;
  document.title = i18next.t('manualApp.name');
}

/** Reads the texts of the shared screens and those of this program. */
export async function startTexts(language: AppLanguage): Promise<void> {
  await i18next.use(initReactI18next).init({
    lng: language,
    fallbackLng: 'en-US',
    resources: Object.fromEntries(APP_LANGUAGES.map((entry) => [entry, { translation: resourcesOf(entry) }])),
    interpolation: { escapeValue: false },
  });
  tellPage(language);
}
export async function speak(language: AppLanguage): Promise<void> {
  await i18next.changeLanguage(language);
  tellPage(language);
}
