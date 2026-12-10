/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { PlaneConfigView } from '@/common/types/todo/planeTypes';
import {
  samePlaneProject,
  WORKBENCH_PLANE_PROJECTS_LIMIT,
  type WorkbenchPlaneProject,
} from '@/common/types/todo/workbench';
import type { WorkbenchEntry } from '@renderer/pages/todo/workbench/useWorkbenches';

const keyOf = (project: Pick<WorkbenchPlaneProject, 'connection_id' | 'project_id'>): string =>
  `${project.connection_id}/${project.project_id}`;

const labelOf = (project: Pick<WorkbenchPlaneProject, 'name' | 'identifier'>): string =>
  project.identifier && project.identifier !== project.name ? `${project.name} (${project.identifier})` : project.name;

type Choice = { project: WorkbenchPlaneProject; connection: string; owner: string | null };

/**
 * The Plane projects to choose from: every project of the connections' last syncs, plus the bound
 * ones a sync no longer lists. A project bound to another workbench names it and cannot be chosen.
 */
export function planeProjectChoices(
  config: PlaneConfigView | undefined,
  bound: readonly WorkbenchPlaneProject[],
  others: readonly WorkbenchEntry[]
): Choice[] {
  const ownerOf = (project: WorkbenchPlaneProject): string | null =>
    others.find((entry) => entry.plane_projects.some((taken) => samePlaneProject(taken, project)))?.team.name ?? null;
  const choices: Choice[] = [];
  for (const connection of config?.connections ?? []) {
    for (const listed of connection.projects ?? []) {
      const project = {
        connection_id: connection.id,
        project_id: listed.id,
        name: listed.name,
        identifier: listed.identifier,
      };
      choices.push({ project, connection: connection.name, owner: ownerOf(project) });
    }
  }
  for (const project of bound) {
    if (choices.some((choice) => samePlaneProject(choice.project, project))) continue;
    const connection = config?.connections.find((entry) => entry.id === project.connection_id)?.name ?? '';
    choices.push({ project, connection, owner: null });
  }
  return choices;
}

/** Plane projects bound to the workbench, in its settings dialog. */
export default function PlaneProjectsField({
  value,
  onChange,
  others,
}: {
  value: WorkbenchPlaneProject[];
  onChange: (next: WorkbenchPlaneProject[]) => void;
  /** The other workbenches, whose Plane projects cannot be chosen here. */
  others: readonly WorkbenchEntry[];
}) {
  const { t } = useTranslation();
  const { data: config, isLoading } = useSWR<PlaneConfigView>('workbench/plane-config', () =>
    ipcBridge.plane.config.invoke()
  );
  const choices = useMemo(() => planeProjectChoices(config, value, others), [config, value, others]);
  const connections = config?.connections ?? [];
  const severalConnections = new Set(choices.map((choice) => choice.connection)).size > 1;

  if (!isLoading && connections.length === 0 && value.length === 0) {
    return (
      <div className='text-12px leading-18px text-t-tertiary' data-testid='workbench-plane-none'>
        {t('team.workbench.settings.planeNotConnected')}
      </div>
    );
  }

  return (
    <Select
      mode='multiple'
      allowClear
      loading={isLoading}
      placeholder={
        choices.length === 0
          ? t('team.workbench.settings.planeNotSynced')
          : t('team.workbench.settings.planeProjectsPlaceholder')
      }
      value={value.map(keyOf)}
      onChange={(keys: string[]) =>
        onChange(
          keys.slice(0, WORKBENCH_PLANE_PROJECTS_LIMIT).flatMap((key): WorkbenchPlaneProject[] => {
            const choice = choices.find((entry) => keyOf(entry.project) === key);
            return choice ? [choice.project] : [];
          })
        )
      }
      options={choices.map((choice) => ({
        value: keyOf(choice.project),
        disabled: choice.owner !== null,
        label: [
          labelOf(choice.project),
          severalConnections && choice.connection ? ` · ${choice.connection}` : '',
          choice.owner ? ` · ${t('team.workbench.settings.planeTaken', { name: choice.owner })}` : '',
        ].join(''),
      }))}
      data-testid='workbench-plane-projects'
    />
  );
}
