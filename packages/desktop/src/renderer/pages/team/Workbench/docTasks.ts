/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import dayjs from 'dayjs';
import { ipcBridge } from '@/common';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import { resolveDefaultTeamAgentModel } from '../components/teamCreateModelResolver';

/** The built-in documentation expert (AionCore assistant id). */
export const DOC_EXPERT_ID = 'woody-doc-specialist';

/** The expert's jobs: the user manual, the order specification, the requirement check (as doc_standard names them). */
export type DocTaskKind = 'manual' | 'spec' | 'check';

const FILE_KEYS: Record<DocTaskKind, string> = {
  manual: 'team.workbench.docs.manualFile',
  spec: 'team.workbench.docs.specFile',
  check: 'team.workbench.docs.checkFile',
};

/** The team's documentation expert, when it has one. */
export function findDocExpert(team: TTeam): TeamAssistant | undefined {
  return team.assistants.find((member) => member.assistant_id === DOC_EXPERT_ID);
}

/** Add the documentation expert to the team, on the model the team would give any new member. */
export async function addDocExpert(team: TTeam, name: string): Promise<TeamAssistant> {
  const model = await resolveDefaultTeamAgentModel({ assistant_id: DOC_EXPERT_ID, assistant_backend: 'aionrs' });
  return ipcBridge.team.addAgent.invoke({
    team_id: team.id,
    assistant: { role: 'teammate', assistant_name: name, assistant_id: DOC_EXPERT_ID, model },
  });
}

/** Characters Windows does not allow in file names (names typed in the app hold no control characters). */
const UNSAFE_NAME = /[<>:"/\\|?*]+/g;

/** The file a task asks for, named after the workbench and the day, e.g. 北辰A1_用户手册_2026-12-06.docx. */
export function docTaskFileName(t: TFunction, kind: DocTaskKind, workbenchName: string, now = Date.now()): string {
  const date = dayjs(now).format('YYYY-MM-DD');
  const project = workbenchName.replace(UNSAFE_NAME, '').replace(/\s+/g, '') || 'project';
  return t(FILE_KEYS[kind], { project, date });
}

export type DocTaskContext = {
  workbenchName: string;
  codeFolder: string;
  requirementsDir: string;
  /** The team's output folder; the expert's own output folder is used when there is none. */
  outputDir: string | null;
  fileName: string;
};

/** What the documentation expert reads: where everything is, the standard to follow and what to produce. */
export function docTaskMessage(t: TFunction, kind: DocTaskKind, context: DocTaskContext): string {
  const output = context.outputDir
    ? t('team.workbench.docs.task.output', { dir: context.outputDir, file: context.fileName })
    : t('team.workbench.docs.task.outputOwn', { file: context.fileName });
  return [
    t(`team.workbench.docs.task.${kind}Intro`, { name: context.workbenchName }),
    t('team.workbench.docs.task.code', { dir: context.codeFolder }),
    t('team.workbench.docs.task.requirements', { dir: context.requirementsDir }),
    t('team.workbench.docs.task.library'),
    output,
    t('team.workbench.docs.task.standard', { kind }),
    t(`team.workbench.docs.task.${kind}Steps`),
  ].join('\n');
}
