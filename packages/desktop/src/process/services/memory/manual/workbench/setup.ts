/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The manual service with the user's document standards and the build of the code. Woody and the
 * manual program of its own are both put together here, so that they write the same manual.
 */

import fs from 'fs';
import path from 'path';
import {
  BUILTIN_LANGUAGES,
  builtinLanguageOf,
  type BuiltinLanguage,
  type ChapterLabel,
  type ModuleGuideView,
  type TemplateChapter,
} from '@/common/types/todo/docStandards';
import type { ManualArea } from '@/common/types/todo/manualRun';
import type { CmakeService } from '@process/services/cmake';
import { createDocStandardsStore } from '@process/services/todo/docStandards';
import { beyondGuides, guidesFor, guidesText, matchGuides } from '../checks/guides';
import type { Translate } from '../confirmation';
import { createManualService } from '../index';
import { builtinTemplateFile, chaptersOfBuiltin } from '../office/builtin';
import { chapterSources, LABEL_LEVELS } from '../office/sources';
import { openWord } from '../office/template';

export type ManualSetupOptions = {
  /** The folder of the document standards. */
  dir: string;
  cmake: () => Promise<Pick<CmakeService, 'compiledCode' | 'compiledBuilds'>>;
  /** What the user speaks, as the app is set. */
  appLanguage: () => string;
  t: Translate;
};

/** Evidence for a manual waits this long for the compile status of its lines. */
const COMPILED_LINES_MS = 20_000;

export function createManualSetup({ dir, cmake, appLanguage, t }: ManualSetupOptions) {
  const standards = createDocStandardsStore(dir);
  const manualStandard = () => standards.get().standards.manual;
  /** The built-in template serves until the user chooses one of their own. */
  const builtinLanguage = (): BuiltinLanguage => builtinLanguageOf(manualStandard().builtin, appLanguage());
  const builtinFile = (language = builtinLanguage()): Promise<string> =>
    builtinTemplateFile(path.join(dir, 'builtin'), language);
  const template = async (language?: BuiltinLanguage): Promise<string> =>
    manualStandard().template?.path ?? builtinFile(language);
  const chapterLabels = (language = builtinLanguage()): ChapterLabel[] => {
    const { template: own, chapters = [] } = manualStandard();
    return own ? chapters : chaptersOfBuiltin(language, chapters);
  };
  const spoken = (): BuiltinLanguage => builtinLanguageOf(undefined, appLanguage());
  const guides = (): ModuleGuideView[] => guidesFor(spoken(), manualStandard().guides);
  /** The language a new manual is written in; undefined with a template of the user, which has one of its own. */
  const language = (): BuiltinLanguage | undefined => (manualStandard().template ? undefined : builtinLanguage());

  const compiledCode = async (workspace: string, chosen?: string) => (await cmake()).compiledCode(workspace, chosen);
  const manual = createManualService({
    template: (wanted) => {
      const { template: own, builtin } = manualStandard();
      // A manual from before they kept their language stays with its template when that of the app changes.
      if (!own && !builtin) standards.setBuiltin(builtinLanguage());
      return template(wanted);
    },
    language,
    chapters: chapterLabels,
    rules: () => manualStandard().rules,
    guides,
    beyond: () => beyondGuides(spoken()),
    codeGuide: () => standards.get().code_guide,
    chats: () => standards.get().check_chats,
    spoken,
    format: () => manualStandard().format,
    // Without a configured build the manual can still be written; its compile status is unknown then.
    build: (workspace, chosen) =>
      compiledCode(workspace, chosen).then(
        ({ label }) => label || 'default',
        (): null => null
      ),
    builds: async (workspace) => (await cmake()).compiledBuilds(workspace).catch((): string[] => []),
    inputs: (workspace, chosen) =>
      compiledCode(workspace, chosen)
        .then((code) => code.inputs())
        .catch((): null => null),
    compiled: (workspace, chosen) => async (places) => {
      const code = await compiledCode(workspace, chosen).catch((): null => null);
      if (!code) return null;
      const absolute = places.map(({ file, line }) => ({ file: path.resolve(workspace, file), line }));
      return code.lines(absolute, COMPILED_LINES_MS);
    },
    t,
  });

  return {
    standards,
    manual,
    language,
    builtinLanguage,
    builtinFile,
    guides,
    /** What a manual can be asked for without a requirement list: the checklists, as either language calls them. */
    areas(): ManualArea[] {
      const [zh, en] = BUILTIN_LANGUAGES.map((entry) => guidesFor(entry));
      return guides()
        .filter(({ text }) => text.trim())
        .map(({ id, name, origin }) => {
          const [inChinese, inEnglish] = [zh, en].map((known) => known.find((guide) => guide.id === id)?.name ?? name);
          return { name, called: origin === 'builtin' ? { zh: inChinese, en: inEnglish } : { zh: name, en: name } };
        });
    },
    /** The checklists for an expert that writes without the program. */
    async guidesFile(): Promise<string> {
      const file = path.join(dir, 'checklists.md');
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(file, guidesText(guides()), 'utf8');
      return file;
    },
    /** The main chapters of the template with where they come from, for the settings. */
    async chapters(): Promise<TemplateChapter[]> {
      const word = await openWord(await template());
      const known = guides();
      return chapterSources(word.chapters, chapterLabels())
        .filter((chapter) => chapter.level <= LABEL_LEVELS)
        .map((chapter) =>
          chapter.source === 'generated' && !chapter.inherited
            ? { ...chapter, guides: matchGuides(known, chapter.title, []).map(({ name }) => name) }
            : chapter
        );
    },
  };
}

export type ManualSetup = ReturnType<typeof createManualSetup>;
