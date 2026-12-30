/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The texts of the manual program: its own, those of the screens it shares with Woody, and other
 * words for the few of them that speak of Woody's workbenches and teams.
 */

import commonEn from '@renderer/services/i18n/locales/en-US/common.json';
import { agentError as agentErrorEn } from '@renderer/services/i18n/locales/en-US/conversation.json';
import settingsEn from '@renderer/services/i18n/locales/en-US/settings.json';
import teamEn from '@renderer/services/i18n/locales/en-US/team.json';
import commonZh from '@renderer/services/i18n/locales/zh-CN/common.json';
import { agentError as agentErrorZh } from '@renderer/services/i18n/locales/zh-CN/conversation.json';
import settingsZh from '@renderer/services/i18n/locales/zh-CN/settings.json';
import teamZh from '@renderer/services/i18n/locales/zh-CN/team.json';
import type { AppLanguage } from '../shared/types';
import en from './en-US.json';
import zh from './zh-CN.json';

type Texts = { [key: string]: string | Texts };

/** `over` wins; both keep what the other lacks. */
export function mergedTexts(base: Texts, over: Texts): Texts {
  const merged = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const before = merged[key];
    merged[key] = typeof value === 'object' && typeof before === 'object' ? mergedTexts(before, value) : value;
  }
  return merged;
}

const SHARED: Record<AppLanguage, Texts> = {
  'zh-CN': {
    common: commonZh,
    conversation: { agentError: agentErrorZh },
    settings: settingsZh,
    team: teamZh,
  } as Texts,
  'en-US': {
    common: commonEn,
    conversation: { agentError: agentErrorEn },
    settings: settingsEn,
    team: teamEn,
  } as Texts,
};
export const OWN: Record<AppLanguage, { manualApp: Texts; instead: Texts }> = { 'zh-CN': zh, 'en-US': en };

export const resourcesOf = (language: AppLanguage): Texts => ({
  ...mergedTexts(SHARED[language], OWN[language].instead),
  manualApp: OWN[language].manualApp,
});
