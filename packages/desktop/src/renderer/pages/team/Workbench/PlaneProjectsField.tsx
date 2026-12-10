/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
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

export type PlaneProjectChoice = { project: WorkbenchPlaneProject; connection: string; owner: string | null };
type Choice = PlaneProjectChoice;

/** Lower-cases and drops spaces and punctuation, so "zhenghe-m2" finds "Zhenghe M2". */
const squash = (text: string): string => text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** How well one typed word finds a text: 0 when it does not, higher for a closer hit. */
const wordScore = (word: string, text: string): number => {
  if (!text) return 0;
  if (text === word) return 100;
  if (text.startsWith(word)) return 80;
  if (text.includes(word)) return 60;
  // The letters in order with gaps ("北电" in "北辰电表", "bdb" in "bcdb"); a tighter hit scores higher.
  let at = -1;
  let start = -1;
  for (const char of word) {
    at = text.indexOf(char, at + 1);
    if (at < 0) return 0;
    if (start < 0) start = at;
  }
  return 10 + Math.round((30 * word.length) / (at - start + 1));
};

/**
 * How well a typed query finds a Plane project by its name, identifier or connection: 0 when a
 * word of the query is missing, higher for closer hits. Case, spaces and punctuation do not
 * count, and a word may skip letters. An empty query finds everything.
 */
export function planeProjectMatch(query: string, choice: Choice): number {
  const words = query.split(/\s+/).map(squash).filter(Boolean);
  if (words.length === 0) return 1;
  const fields = [choice.project.name, choice.project.identifier, choice.connection].map(squash);
  let total = 0;
  for (const word of words) {
    const best = Math.max(...fields.map((field) => wordScore(word, field)));
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

/** The choices a query finds, best first; a free project comes before a taken one that scores the same. */
export function searchPlaneProjects(choices: readonly Choice[], query: string): Choice[] {
  if (!query.trim()) return [...choices];
  return choices
    .map((choice) => ({ choice, score: planeProjectMatch(query, choice) }))
    .filter((entry) => entry.score > 0)
    .toSorted((a, b) => b.score - a.score || Number(a.choice.owner !== null) - Number(b.choice.owner !== null))
    .map((entry) => entry.choice);
}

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
  const [query, setQuery] = useState('');
  // Best matches first; the rest stay as options so chosen ones keep their names as tags.
  const ordered = useMemo(() => {
    const found = searchPlaneProjects(choices, query);
    const shown = new Set(found);
    return [...found, ...choices.filter((choice) => !shown.has(choice))];
  }, [choices, query]);
  const filterOption = (input: string, option: React.ReactElement): boolean => {
    const key = (option.props as { value?: string }).value;
    const choice = choices.find((entry) => keyOf(entry.project) === key);
    return choice !== undefined && planeProjectMatch(input, choice) > 0;
  };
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
      showSearch
      inputValue={query}
      onInputValueChange={setQuery}
      filterOption={filterOption}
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
      options={ordered.map((choice) => ({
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
