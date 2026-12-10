/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TFunction } from 'i18next';
import type { PlaneIssueKind, PlaneStateGroup } from '@/common/types/todo/planeTypes';
import type {
  PlaneSurvey,
  PlaneSurveyBlock,
  PlaneSurveyKindStats,
  PlaneSurveyProbe,
  PlaneSurveyProject,
  PlaneSurveySample,
} from '@/common/types/todo/planeSurvey';

/**
 * The template survey as the Markdown file the user sends to the developer. Project names stay
 * out: projects appear only as P1, P2, …, and the screen shows which is which.
 */

const KINDS: PlaneIssueKind[] = ['task', 'defect'];
const GROUPS: PlaneStateGroup[] = ['backlog', 'unstarted', 'started', 'completed', 'cancelled'];

const pad = (value: number): string => String(value).padStart(2, '0');

/** Local "YYYY-MM-DD HH:mm". */
export function surveyTime(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** A value inside a Markdown table cell. */
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');

/** Text inside a fenced code block. */
const fenced = (text: string): string => text.replace(/```/g, '`​``');

const table = (header: string[], rows: string[][]): string[] => [
  `| ${header.map(cell).join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
];

function probeText(probe: PlaneSurveyProbe, t: TFunction): string {
  if (probe.failed === 0) return t('settings.plane.survey.report.probeOk', { count: probe.ok });
  const reason = `${t(`todo.plane.errors.${probe.error ?? 'HTTP'}`)}${probe.status ? ` (HTTP ${probe.status})` : ''}`;
  return probe.ok > 0
    ? t('settings.plane.survey.report.probePartial', { ok: probe.ok, failed: probe.failed, reason })
    : t('settings.plane.survey.report.probeFailed', { count: probe.failed, reason });
}

function projectSection(project: PlaneSurveyProject, t: TFunction): string[] {
  const r = (key: string, options?: Record<string, unknown>) => t(`settings.plane.survey.report.${key}`, options);
  const lines = [`### ${project.alias}`, ''];
  if (project.not_member) return [...lines, r('notMember'), ''];
  const { items } = project;
  lines.push(
    `- ${r('projectItems', {
      total: items.total,
      mine: items.mine,
      task: items.task,
      defect: items.defect,
      byType: items.by_type,
      byLabel: items.by_label,
    })}`
  );
  const groups = GROUPS.filter((group) => items.groups[group]).map(
    (group) => `${r(`groups.${group}`)} ${items.groups[group]}`
  );
  if (groups.length) lines.push(`- ${r('projectGroups', { groups: groups.join(r('separator')) })}`);
  if (project.error) lines.push(`- ${r('projectError', { reason: t(`todo.plane.errors.${project.error}`) })}`);
  lines.push('');
  if (project.states.length) {
    lines.push(
      ...table(
        [r('stateName'), r('stateGroup'), r('stateDefault')],
        project.states.map((state) => [state.name, r(`groups.${state.group}`), state.default ? r('yes') : ''])
      ),
      ''
    );
  } else lines.push(r('noStates'), '');
  lines.push(project.labels.length ? r('labels', { labels: project.labels.join(r('separator')) }) : r('noLabels'), '');
  if (project.types === null) lines.push(r('noTypes'), '');
  else if (project.types.length === 0) lines.push(r('typesEmpty'), '');
  else {
    lines.push(
      ...table(
        [r('typeName'), r('typeDefault'), r('typeProperties')],
        project.types.map((type) => [
          type.name,
          type.default ? r('yes') : '',
          type.properties
            .map((property) =>
              r(property.required ? 'propertyRequired' : 'property', { name: property.name, type: property.type })
            )
            .join(r('separator')) || r('none'),
        ])
      ),
      ''
    );
  }
  return lines;
}

function templateSection(kind: PlaneIssueKind, stats: PlaneSurveyKindStats, t: TFunction): string[] {
  const r = (key: string, options?: Record<string, unknown>) => t(`settings.plane.survey.report.${key}`, options);
  const lines = [
    `### ${r('templateKind', { kind: r(`kinds.${kind}`), items: stats.items, described: stats.described })}`,
    '',
  ];
  if (stats.lines.length === 0) return [...lines, r('templateNone'), ''];
  return [
    ...lines,
    ...table(
      [r('templateLine'), r('templateText'), r('templateForm'), r('templateCount')],
      stats.lines.map((line) => [
        String(line.position + 1),
        line.text,
        [line.path, line.bold ? r('bold') : '', line.lead ? r('leadForm') : ''].filter(Boolean).join(r('separator')),
        `${line.items}/${stats.described}`,
      ])
    ),
    '',
  ];
}

/** One line of a structure listing: where it sits, then its kept text or how much was hidden. */
function blockLine(block: PlaneSurveyBlock, t: TFunction): string {
  const r = (key: string, options?: Record<string, unknown>) => t(`settings.plane.survey.report.${key}`, options);
  const where = block.row !== undefined ? `${block.path}@r${block.row + 1}c${(block.col ?? 0) + 1}` : block.path;
  let content: string;
  if (block.text !== undefined) content = block.text;
  else if (block.lead !== undefined) content = `${block.lead} [${block.hidden}]`;
  else content = block.hidden > 0 ? `[${block.hidden}]` : r('empty');
  const extras = [block.bold ? r('bold') : '', block.images ? r('images', { count: block.images }) : ''].filter(
    Boolean
  );
  return `${where} | ${content}${extras.length ? `  (${extras.join(', ')})` : ''}`;
}

function sampleSection(sample: PlaneSurveySample, index: number, t: TFunction): string[] {
  const r = (key: string, options?: Record<string, unknown>) => t(`settings.plane.survey.report.${key}`, options);
  const lines = [
    `### ${r('sampleTitle', {
      index: index + 1,
      kind: r(`kinds.${sample.kind}`),
      project: sample.project,
      state: sample.state ?? '?',
      group: sample.group ? r(`groups.${sample.group}`) : '?',
    })}${sample.source === 'given' ? r('sampleGiven', { line: sample.given }) : r('samplePicked')}`,
    '',
    r('structure'),
    '',
    '```text',
    ...(sample.blocks.length ? sample.blocks.map((block) => fenced(blockLine(block, t))) : [r('emptyDescription')]),
    '```',
    '',
    r('html'),
    '',
    '```html',
    fenced(sample.html || r('emptyDescription')),
    '```',
    '',
  ];
  if (sample.truncated) lines.push(r('truncated'), '');
  if (sample.comments === null) lines.push(r('commentsUnread'), '');
  else if (sample.comments) {
    if (sample.comments.length === 0) lines.push(r('commentsNone'), '');
    else {
      lines.push(r('comments', { count: sample.comments.length }), '', '```text');
      sample.comments.forEach((blocks, at) => {
        lines.push(`# ${at + 1}`, ...blocks.map((block) => fenced(blockLine(block, t))));
      });
      lines.push('```', '');
    }
  }
  return lines;
}

export function surveyReport(survey: PlaneSurvey, t: TFunction): string {
  const r = (key: string, options?: Record<string, unknown>) => t(`settings.plane.survey.report.${key}`, options);
  const lines: string[] = [
    `# ${r('title')}`,
    '',
    `- ${r('connection', { name: survey.connection })}`,
    `- ${r('collectedAt', { time: surveyTime(survey.collected_at) })}`,
    `- ${r('version', { version: survey.app_version || '?' })}`,
    '',
    `> ${r('privacy', { count: survey.min_repeat })}`,
    '',
    `## 1. ${r('apiTitle')}`,
    '',
    `- ${r('issuePath', { path: survey.issue_path })}`,
    `- ${r(`descriptionSource.${survey.description_source}`)}`,
    '',
    ...table(
      [r('endpoint'), r('result')],
      survey.probes.map((probe) => [r(`endpoints.${probe.endpoint}`), probeText(probe, t)])
    ),
    '',
    `## 2. ${r('projectsTitle', { count: survey.projects.length })}`,
    '',
    ...survey.projects.flatMap((project) => projectSection(project, t)),
    `## 3. ${r('fieldsTitle', { count: survey.field_items })}`,
    '',
  ];
  if (survey.fields.length) {
    lines.push(
      ...table(
        [r('fieldKey'), r('fieldTypes'), r('fieldFilled'), r('fieldStandard'), r('fieldNested')],
        survey.fields.map((field) => [
          field.key,
          field.types.join(', '),
          String(field.filled),
          field.standard ? r('yes') : r('no'),
          field.nested?.join(', ') ?? '',
        ])
      ),
      ''
    );
  } else lines.push(r('none'), '');
  lines.push(`## 4. ${r('templateTitle')}`, '', r('templateIntro', { count: survey.min_repeat }), '');
  for (const kind of KINDS) lines.push(...templateSection(kind, survey.template[kind], t));
  lines.push(`## 5. ${r('samplesTitle')}`, '', r('samplesIntro'), '');
  if (survey.samples.length === 0) lines.push(r('none'), '');
  survey.samples.forEach((sample, index) => lines.push(...sampleSection(sample, index, t)));
  if (survey.sample_errors.length) {
    lines.push(`## 6. ${r('sampleErrorsTitle')}`, '');
    for (const failure of survey.sample_errors) {
      lines.push(`- ${r('sampleError', { line: failure.given, reason: t(`todo.plane.errors.${failure.error}`) })}`);
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}
