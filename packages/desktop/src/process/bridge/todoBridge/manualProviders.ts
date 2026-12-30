/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What the settings of the document standards and the screens of a manual call. Woody names a
 * project by its team, the manual program by its own id; both answer the same calls.
 */

import fs from 'fs';
import { ipcBridge } from '@/common';
import { describeDocSample } from '@process/services/todo/docSample';
import { exportStandards, importStandards } from '@process/services/todo/docStandards/exchange';
import type { Translate } from '@process/services/memory/manual/confirmation';
import type { ManualDriveService } from '@process/services/memory/manual/workbench/drive';
import type { ManualSetup } from '@process/services/memory/manual/workbench/setup';

export function provideDocStandards(
  { standards, chapters, guides, builtinFile }: ManualSetup,
  askSavePath: (name: string, filter: { name: string; extensions: string[] }) => Promise<string | null>,
  t: Translate
): void {
  const calls = ipcBridge.docStandards;
  calls.get.provider(async () => standards.get());
  calls.save.provider(async (input) => standards.save(input));
  calls.setTemplate.provider(({ kind, path: source }) => standards.setTemplate(kind, source));
  calls.describeSample.provider(async (sample) =>
    describeDocSample('path' in sample ? sample.path : await builtinFile(sample.builtin))
  );
  calls.chapters.provider(() => chapters());
  calls.guides.provider(async () => guides());
  calls.saveGuide.provider(async (guide) => {
    standards.saveGuide(guide);
    return guides();
  });
  calls.removeGuide.provider(async ({ id }) => {
    standards.removeGuide(id);
    return guides();
  });
  calls.saveChapters.provider(async ({ labels }) => standards.saveChapters(labels));
  calls.setBuiltin.provider(async ({ language }) => standards.setBuiltin(language));
  calls.exportBuiltin.provider(async ({ language }) => {
    const file = await builtinFile(language);
    const target = await askSavePath(t('settings.docStandards.builtin.fileName'), {
      name: t('settings.docStandards.fileTypes.docx'),
      extensions: ['docx'],
    });
    if (target) await fs.promises.copyFile(file, target);
    return target;
  });
  calls.exportAll.provider(async () => {
    const target = await askSavePath(t('settings.docStandards.exchange.fileName'), {
      name: t('settings.docStandards.exchange.fileType'),
      extensions: ['json'],
    });
    if (target) await exportStandards(standards, target);
    return target;
  });
  calls.importAll.provider(({ path: file }) => importStandards(standards, file));
}

export function provideManualRun(
  { standards, manual, areas, builtinLanguage }: ManualSetup,
  drive: ManualDriveService,
  /** The project folder; null when there is none. */
  folderOf: (id: string) => Promise<string | null>
): void {
  const calls = ipcBridge.manualRun;
  const workspaceOf = async (id: string): Promise<string> => {
    const workspace = await folderOf(id);
    if (!workspace) throw new Error('manualRun.noProject');
    return workspace;
  };
  calls.state.provider(async ({ team_id }) => {
    const workspace = await folderOf(team_id);
    if (!workspace) return null;
    const { template } = standards.get().standards.manual;
    const [run, overview] = await Promise.all([manual.view(workspace), manual.overview(workspace)]);
    return {
      template: template ? { name: template.name } : { builtin: run?.language ?? builtinLanguage() },
      overview,
      run,
      drive: drive.state(workspace),
    };
  });
  calls.overview.provider(async ({ team_id }) => manual.overview(await workspaceOf(team_id)));
  calls.overviewText.provider(async ({ team_id }) => manual.overviewText(await workspaceOf(team_id)));
  calls.setOverview.provider(async ({ team_id, file }) => {
    const workspace = await workspaceOf(team_id);
    // The chats at work were told what the document said.
    if (drive.state(workspace)?.state === 'running') throw new Error('manualRun.running');
    await manual.setOverview(workspace, file);
  });
  calls.builds.provider(async ({ team_id }) => manual.builds(await workspaceOf(team_id)));
  calls.listInfo.provider(({ list, sheet }) => manual.listInfo(list, sheet));
  calls.areas.provider(async () => areas());
  calls.start.provider(async ({ team_id, ...order }) => drive.start(team_id, await workspaceOf(team_id), order));
  calls.changes.provider(async ({ team_id, ...input }) =>
    manual.changes(await workspaceOf(team_id), { ...input, output: '', cover: [] })
  );
  calls.update.provider(async ({ team_id, ...input }) => {
    const workspace = await workspaceOf(team_id);
    await drive.decide(team_id, workspace, () => manual.update(workspace, input));
  });
  calls.resume.provider(async ({ team_id }) => drive.start(team_id, await workspaceOf(team_id)));
  calls.stop.provider(async ({ team_id }) => drive.stop(await workspaceOf(team_id)));
  calls.questions.provider(async ({ team_id }) => manual.questions(await workspaceOf(team_id)));
  calls.decide.provider(async ({ team_id, ...given }) => {
    const workspace = await workspaceOf(team_id);
    await drive.decide(team_id, workspace, () => manual.decided(workspace, given));
  });
  calls.looked.provider(async ({ team_id }) => manual.looked(await workspaceOf(team_id)));
  calls.revise.provider(async ({ team_id, wishes }) => {
    const workspace = await workspaceOf(team_id);
    await drive.decide(team_id, workspace, () => manual.revise(workspace, wishes));
  });
  calls.importDecisions.provider(async ({ team_id, file }) => {
    const workspace = await workspaceOf(team_id);
    await drive.decide(team_id, workspace, async () => {
      const { error, text } = await manual.answer(workspace, { op: 'decide', file });
      if (error) throw new Error(`manualRun.workbook\n${text}`);
    });
  });
}
