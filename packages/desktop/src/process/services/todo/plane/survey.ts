/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import path from 'node:path';
import type { PlaneErrorCode, PlaneIssueKind, PlaneStateGroup } from '@/common/types/todo/planeTypes';
import type {
  PlaneSurvey,
  PlaneSurveyEndpoint,
  PlaneSurveyField,
  PlaneSurveyKindStats,
  PlaneSurveyProbe,
  PlaneSurveyProject,
  PlaneSurveySample,
  PlaneSurveyTemplateLine,
  PlaneSurveyType,
} from '@/common/types/todo/planeSurvey';
import { PlaneApiError, type PlaneClient } from './client';
import { normalizeIdentifier, parseItemUrl } from './details';
import { htmlBlocks, maskBlock, maskHtml, normalizeText, templateCandidates, type HtmlBlock } from './htmlBlocks';
import {
  idOf,
  isDoneGroup,
  issueAssignees,
  issueKind,
  issueStateId,
  memberName,
  type PlaneIssue,
  type PlaneLabel,
  type PlaneMember,
  type PlaneState,
} from './mapping';

/**
 * Reads how a Plane deployment is set up, for building its close templates: states, work item
 * types, labels, the fields of its work item objects and the structure of descriptions. Reading
 * only. Nothing in the result names a person, a project (projects become P1, P2, …), a work item or
 * an address, and description text is kept only where it recurs across work items.
 */

export const SURVEY_MIN_REPEAT = 3;
export const SURVEY_MAX_SAMPLES = 10;
const TEMPLATE_TEXT_MAX = 80;
const PICKS_PER_GROUP = 2;
const LINES_MAX = 60;
const DETAIL_FALLBACK_PER_KIND = 10;
const SAMPLE_COMMENTS = 20;
const SAMPLE_BLOCKS = 150;
const COMMENT_BLOCKS = 40;
const SKELETON_MAX = 6000;
const TYPES_MAX = 10;
const LABELS_MAX = 80;
const FIELDS_MAX = 120;
const NESTED_MAX = 20;
const KINDS: PlaneIssueKind[] = ['task', 'defect'];
// The report's order; keyed by endpoint so the type checker catches one left out.
const ENDPOINT_ORDER = {
  me: 1,
  members: 2,
  project_members: 3,
  projects: 4,
  states: 5,
  labels: 6,
  issues: 7,
  issue: 8,
  identifier: 9,
  comments: 10,
  issue_types: 11,
  issue_properties: 12,
} satisfies Record<PlaneSurveyEndpoint, number>;
const ENDPOINTS = Object.keys(ENDPOINT_ORDER) as PlaneSurveyEndpoint[];

/** Work item fields of open-source Plane; any other field is this deployment's own. */
const STANDARD_FIELDS = new Set([
  'id',
  'name',
  'description',
  'description_html',
  'description_stripped',
  'description_binary',
  'priority',
  'start_date',
  'target_date',
  'sequence_id',
  'sort_order',
  'completed_at',
  'archived_at',
  'is_draft',
  'created_at',
  'updated_at',
  'deleted_at',
  'created_by',
  'updated_by',
  'project',
  'project_id',
  'workspace',
  'workspace_id',
  'parent',
  'parent_id',
  'state',
  'state_id',
  'estimate_point',
  'point',
  'assignees',
  'assignee_ids',
  'labels',
  'label_ids',
  'type',
  'type_id',
  'issue_type',
  'external_source',
  'external_id',
  'cycle_id',
  'module_ids',
  'link_count',
  'attachment_count',
  'sub_issues_count',
  'is_epic',
  'is_subscribed',
  'state_detail',
  'project_detail',
  'label_details',
  'assignee_details',
]);

/** Addresses, mail addresses, IP addresses and long numbers are never template text. */
const UNSAFE_TEXT = /@|:\/\/|www\.|\b\d{1,3}(?:\.\d{1,3}){3}\b|\d{6,}/i;

export type PlaneSurveyInput = {
  client: PlaneClient;
  connection: string;
  /** Work item links or readable ids (METER-12) the user picked, one per entry. */
  samples: string[];
  now: number;
  appVersion: string;
};

type Scanned = {
  id: string;
  projectId: string;
  project: string;
  kind: PlaneIssueKind;
  state: string | null;
  group: PlaneStateGroup | null;
  updated: string;
  mine: boolean;
  sequence: number | null;
  html: string | null;
  blocks: HtmlBlock[];
  given?: number;
  comments?: HtmlBlock[][] | null;
};

type FieldStat = { types: Set<string>; filled: number; nested?: Set<string> };

const valueType = (value: unknown): string => (Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value);

const hasValue = (value: unknown): boolean =>
  value !== null &&
  value !== undefined &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0) &&
  !(typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0);

const median = (values: number[]): number => {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
};

const bySequence = (a: PlaneState, b: PlaneState) => (a.sequence ?? 0) - (b.sequence ?? 0);

const codeOf = (error: unknown): PlaneErrorCode => (error instanceof PlaneApiError ? error.code : 'HTTP');

export async function collectPlaneSurvey(input: PlaneSurveyInput): Promise<PlaneSurvey> {
  const { client } = input;
  const probes = new Map<PlaneSurveyEndpoint, PlaneSurveyProbe>();
  // Set inside attempt(), so TypeScript must not narrow it to its first value.
  let lastError = 'HTTP' as PlaneErrorCode;

  /** One read; a failure is counted against its endpoint instead of stopping the survey. */
  const attempt = async <T>(endpoint: PlaneSurveyEndpoint, load: () => Promise<T>): Promise<T | undefined> => {
    const probe = probes.get(endpoint) ?? { endpoint, ok: 0, failed: 0 };
    probes.set(endpoint, probe);
    try {
      const value = await load();
      probe.ok += 1;
      return value;
    } catch (error) {
      probe.failed += 1;
      lastError = codeOf(error);
      if (!probe.error) {
        probe.error = lastError;
        if (error instanceof PlaneApiError && error.status) probe.status = error.status;
      }
      return undefined;
    }
  };

  const me = await attempt('me', () => client.me());
  if (!me) throw new PlaneApiError(lastError);
  const members = await attempt('members', () => client.members());
  const listed = await attempt('projects', () => client.projects());
  if (!listed) throw new PlaneApiError(lastError);
  const projects = listed.filter((project) => !project.archived_at);
  // Plane lists public projects the user never joined, but refuses their contents.
  const joined = projects.filter((project) => project.is_member !== false);

  // People's and projects' names never count as template text, even where they recur.
  const names = new Set<string>();
  const addName = (value: string | null | undefined): void => {
    const text = normalizeText(value ?? '').toLowerCase();
    if (text) names.add(text);
  };
  const addPerson = (member: PlaneMember): void => {
    const user = member.member ?? member;
    addName(memberName(member));
    addName(user.display_name);
    addName(user.first_name);
    addName(user.last_name);
    addName(user.email);
    addName(user.email?.split('@')[0]);
  };
  (members ?? []).forEach(addPerson);
  if (!members) {
    // Guests may not list the workspace; the members of their own projects stand in.
    for (const project of joined) {
      (await attempt('project_members', () => client.projectMembers(project.id)))?.forEach(addPerson);
    }
  }
  addName(me.display_name);
  addName(me.email);
  for (const project of projects) {
    addName(project.name);
    addName(project.identifier);
  }
  const nameList = [...names];
  const eligible = (text: string): boolean => {
    if (UNSAFE_TEXT.test(text)) return false;
    const lower = text.toLowerCase();
    return !nameList.some((name) => (name.length >= 3 ? lower.includes(name) : lower === name));
  };

  const fields = new Map<string, FieldStat>();
  let fieldItems = 0;
  const recordFields = (issue: PlaneIssue): void => {
    fieldItems += 1;
    for (const [key, value] of Object.entries(issue)) {
      const stat = fields.get(key) ?? { types: new Set<string>(), filled: 0 };
      stat.types.add(valueType(value));
      if (hasValue(value)) stat.filled += 1;
      if (!STANDARD_FIELDS.has(key) && value && typeof value === 'object') {
        const objects = Array.isArray(value) ? value.slice(0, 3) : [value];
        for (const object of objects) {
          if (!object || typeof object !== 'object' || Array.isArray(object)) continue;
          stat.nested ??= new Set<string>();
          for (const nested of Object.keys(object).slice(0, NESTED_MAX)) stat.nested.add(nested);
        }
      }
      fields.set(key, stat);
    }
  };

  const scanned: Scanned[] = [];
  const projectInfo = new Map<string, { alias: string; states: PlaneState[]; labels: Map<string, string> }>();
  const projectsOut: PlaneSurveyProject[] = [];
  let typesAvailable = true;
  let listHasDescriptions = false;

  for (const [index, project] of projects.entries()) {
    const alias = `P${index + 1}`;
    const states = joined.includes(project) ? await attempt('states', () => client.states(project.id)) : undefined;
    if (!states && (!joined.includes(project) || lastError === 'FORBIDDEN')) {
      projectsOut.push({
        alias,
        name: project.name,
        states: [],
        labels: [],
        types: null,
        items: { total: 0, mine: 0, task: 0, defect: 0, by_type: 0, by_label: 0, groups: {} },
        not_member: true,
      });
      continue;
    }
    const labels = (await attempt('labels', () => client.labels(project.id))) ?? [];
    const issues = await attempt('issues', () => client.issues(project.id));
    const issuesError = issues ? undefined : lastError;

    let types: PlaneSurveyType[] | null = null;
    if (typesAvailable) {
      const found = await attempt('issue_types', () => client.issueTypes(project.id));
      if (!found) typesAvailable = false;
      else {
        types = [];
        for (const type of found.types.filter((entry) => entry.is_active !== false).slice(0, TYPES_MAX)) {
          const properties = await attempt('issue_properties', () =>
            client.issueTypeProperties(project.id, type.id, found.segment)
          );
          types.push({
            name: type.name ?? '',
            default: Boolean(type.is_default),
            properties: (properties ?? [])
              .filter((property) => property.is_active !== false)
              .map((property) => ({
                name: property.display_name || property.name || '',
                type: [property.property_type, property.relation_type].filter(Boolean).join('/') || 'unknown',
                required: Boolean(property.is_required),
                multi: Boolean(property.is_multi),
              })),
          });
        }
      }
    }

    const labelNames = new Map(labels.map((label: PlaneLabel) => [label.id, label.name]));
    const stateById = new Map((states ?? []).map((state) => [state.id, state]));
    projectInfo.set(project.id, { alias, states: states ?? [], labels: labelNames });
    const counts: PlaneSurveyProject['items'] = {
      total: 0,
      mine: 0,
      task: 0,
      defect: 0,
      by_type: 0,
      by_label: 0,
      groups: {},
    };
    for (const issue of issues ?? []) {
      if (issue.archived_at || issue.is_draft) continue;
      recordFields(issue);
      if ('description_html' in issue) listHasDescriptions = true;
      const kind = issueKind(issue, labelNames);
      const byType = issueKind({ ...issue, labels: [], label_ids: [] }, new Map()) === 'defect';
      const state = stateById.get(issueStateId(issue) ?? '');
      const mine = issueAssignees(issue).includes(me.id);
      counts.total += 1;
      counts[kind] += 1;
      if (mine) counts.mine += 1;
      if (kind === 'defect') counts[byType ? 'by_type' : 'by_label'] += 1;
      if (state) counts.groups[state.group] = (counts.groups[state.group] ?? 0) + 1;
      scanned.push({
        id: issue.id,
        projectId: project.id,
        project: alias,
        kind,
        state: state?.name ?? null,
        group: state?.group ?? null,
        updated: issue.updated_at ?? issue.created_at ?? '',
        mine,
        sequence: issue.sequence_id ?? null,
        html: issue.description_html ?? null,
        blocks: [],
      });
    }

    projectsOut.push({
      alias,
      name: project.name,
      states: (states ?? []).toSorted(bySequence).map((state) => ({
        name: state.name,
        group: state.group,
        default: Boolean(state.default),
      })),
      labels: labels
        .map((label) => label.name)
        .filter(Boolean)
        .slice(0, LABELS_MAX),
      types,
      items: counts,
      ...(issuesError ? { error: issuesError } : {}),
    });
  }

  // Some deployments leave descriptions out of lists: read a few work items one by one.
  let descriptionSource: PlaneSurvey['description_source'] = listHasDescriptions ? 'list' : 'none';
  if (!listHasDescriptions) {
    const order = scanned.toSorted((a, b) => Number(b.mine) - Number(a.mine) || b.updated.localeCompare(a.updated));
    for (const kind of KINDS) {
      for (const item of order.filter((entry) => entry.kind === kind).slice(0, DETAIL_FALLBACK_PER_KIND)) {
        const detail = await attempt('issue', () => client.issue(item.projectId, item.id));
        if (detail && 'description_html' in detail) {
          item.html = detail.description_html ?? null;
          descriptionSource = 'detail';
        }
      }
    }
  }

  // The user's samples: read whole, with their latest comments.
  const sampleErrors: PlaneSurvey['sample_errors'] = [];
  const lines = [...new Set(input.samples.map((line) => line.trim()).filter(Boolean))].slice(0, SURVEY_MAX_SAMPLES);
  for (const [index, line] of lines.entries()) {
    const given = index + 1;
    const url = normalizeIdentifier(line) ? null : parseItemUrl(line);
    const identifier = normalizeIdentifier(line) ?? (url && 'identifier' in url ? url.identifier : null);
    let issue: PlaneIssue | undefined;
    let projectId: string | null = null;
    if (identifier) {
      issue = await attempt('identifier', () => client.issueByIdentifier(identifier));
      projectId = issue ? issue.project_id || idOf(issue.project) : null;
    } else if (url && 'issue_id' in url) {
      issue = await attempt('issue', () => client.issue(url.project_id, url.issue_id));
      projectId = url.project_id;
    } else {
      sampleErrors.push({ given, error: 'INVALID_URL' });
      continue;
    }
    if (!issue || !projectId) {
      sampleErrors.push({ given, error: issue ? 'NOT_FOUND' : lastError });
      continue;
    }
    const sampleProject = projectId;
    let info = projectInfo.get(sampleProject);
    if (!info) {
      const states = (await attempt('states', () => client.states(sampleProject))) ?? [];
      const labels = (await attempt('labels', () => client.labels(sampleProject))) ?? [];
      info = { alias: '?', states, labels: new Map(labels.map((label) => [label.id, label.name])) };
      projectInfo.set(sampleProject, info);
    }
    const sampleIssue = issue;
    const comments = await attempt('comments', () => client.comments(sampleProject, sampleIssue.id));
    const state = info.states.find((entry) => entry.id === issueStateId(issue));
    const entry: Scanned = scanned.find((item) => item.id === issue.id) ?? {
      id: issue.id,
      projectId: sampleProject,
      project: info.alias,
      kind: issueKind(issue, info.labels),
      state: state?.name ?? null,
      group: state?.group ?? null,
      updated: issue.updated_at ?? '',
      mine: issueAssignees(issue).includes(me.id),
      sequence: issue.sequence_id ?? null,
      html: null,
      blocks: [],
    };
    if (!scanned.includes(entry)) scanned.push(entry);
    entry.html = issue.description_html ?? entry.html;
    entry.given = given;
    entry.comments = comments
      ? comments
          .toSorted((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
          .slice(-SAMPLE_COMMENTS)
          .map((comment) => htmlBlocks(comment.comment_html))
      : null;
  }

  // Without samples, still learn whether one work item, a readable id and comments can be read.
  const first = scanned[0];
  if (first && !probes.has('issue')) await attempt('issue', () => client.issue(first.projectId, first.id));
  if (!probes.has('identifier')) {
    const identifierOf = (item: Scanned): string | null => {
      const project = projects.find((entry) => entry.id === item.projectId);
      return project?.identifier && item.sequence ? `${project.identifier}-${item.sequence}` : null;
    };
    const identifier = scanned.map(identifierOf).find(Boolean);
    if (identifier) await attempt('identifier', () => client.issueByIdentifier(identifier));
  }
  if (first && !probes.has('comments')) await attempt('comments', () => client.comments(first.projectId, first.id));

  for (const item of scanned) item.blocks = htmlBlocks(item.html);

  // Template text: short lines and line headings found in enough work items, and looking like a
  // heading in at least one of them.
  const seen = new Map<string, number>();
  const headings = new Set<string>();
  for (const item of scanned) {
    for (const [text, heading] of templateCandidates(item.blocks, TEMPLATE_TEXT_MAX)) {
      seen.set(text, (seen.get(text) ?? 0) + 1);
      if (heading) headings.add(text);
    }
  }
  const keep = new Set(
    [...seen]
      .filter(([text, count]) => count >= SURVEY_MIN_REPEAT && headings.has(text) && eligible(text))
      .map(([text]) => text)
  );
  const score = (item: Scanned): number =>
    item.blocks.filter((block) => keep.has(block.text) || (block.lead !== undefined && keep.has(block.lead))).length;

  const templateOf = (kind: PlaneIssueKind): PlaneSurveyKindStats => {
    const items = scanned.filter((item) => item.kind === kind);
    const described = items.filter((item) => item.blocks.some((block) => block.text || block.images));
    const found = new Map<string, { count: number; positions: number[]; path: string; bold: boolean; lead: boolean }>();
    for (const item of described) {
      const counted = new Set<string>();
      item.blocks.forEach((block, position) => {
        for (const [text, lead] of [
          [block.text, false],
          [block.lead, true],
        ] as const) {
          if (!text || !keep.has(text) || counted.has(text)) continue;
          counted.add(text);
          const bold = lead ? Boolean(block.leadBold) : block.bold;
          const entry = found.get(text) ?? { count: 0, positions: [], path: block.path, bold, lead };
          // Filled templates show which headings take content on the same line.
          if (lead) Object.assign(entry, { lead, bold });
          entry.count += 1;
          entry.positions.push(position);
          found.set(text, entry);
        }
      });
    }
    const lines: PlaneSurveyTemplateLine[] = [...found]
      .filter(([, entry]) => entry.count >= 2)
      .map(([text, entry]) => ({
        text,
        path: entry.path,
        bold: entry.bold,
        lead: entry.lead,
        items: entry.count,
        position: median(entry.positions),
      }))
      .toSorted((a, b) => b.items - a.items)
      .slice(0, LINES_MAX)
      .toSorted((a, b) => a.position - b.position || b.items - a.items);
    return { items: items.length, described: described.length, lines };
  };

  const toSample = (item: Scanned, source: PlaneSurveySample['source']): PlaneSurveySample => {
    const skeleton = maskHtml(item.html, keep, SKELETON_MAX);
    return {
      source,
      ...(item.given ? { given: item.given } : {}),
      project: item.project,
      kind: item.kind,
      state: item.state,
      group: item.group,
      blocks: item.blocks.slice(0, SAMPLE_BLOCKS).map((block) => maskBlock(block, keep)),
      html: skeleton.html,
      truncated: skeleton.truncated || item.blocks.length > SAMPLE_BLOCKS,
      ...(item.comments !== undefined
        ? {
            comments:
              item.comments === null
                ? null
                : item.comments.map((blocks) => blocks.slice(0, COMMENT_BLOCKS).map((block) => maskBlock(block, keep))),
          }
        : {}),
    };
  };

  // Typical descriptions of each kind: closed ones show a filled template, open ones a blank one.
  const picked: Scanned[] = [];
  for (const kind of KINDS) {
    const pool = scanned.filter((item) => !item.given && item.kind === kind && item.blocks.length > 0);
    const before = picked.length;
    for (const done of [true, false]) {
      picked.push(
        ...pool
          .filter((item) => (item.group ? isDoneGroup(item.group) : false) === done && score(item) > 0)
          .toSorted((a, b) => score(b) - score(a) || b.updated.localeCompare(a.updated))
          .slice(0, PICKS_PER_GROUP)
      );
    }
    if (picked.length === before) {
      const latest = pool.toSorted((a, b) => b.updated.localeCompare(a.updated))[0];
      if (latest) picked.push(latest);
    }
  }

  const fieldsOut: PlaneSurveyField[] = [...fields]
    .map(([key, stat]) =>
      Object.assign(
        { key, types: [...stat.types].toSorted(), filled: stat.filled, standard: STANDARD_FIELDS.has(key) },
        stat.nested?.size ? { nested: [...stat.nested].toSorted() } : {}
      )
    )
    .toSorted((a, b) => Number(a.standard) - Number(b.standard) || a.key.localeCompare(b.key))
    .slice(0, FIELDS_MAX);

  return {
    connection: input.connection,
    collected_at: input.now,
    app_version: input.appVersion,
    issue_path: client.workItemPath,
    description_source: descriptionSource,
    min_repeat: SURVEY_MIN_REPEAT,
    probes: ENDPOINTS.flatMap((endpoint) => {
      const probe = probes.get(endpoint);
      return probe ? [probe] : [];
    }),
    projects: projectsOut,
    fields: fieldsOut,
    field_items: fieldItems,
    template: { task: templateOf('task'), defect: templateOf('defect') },
    samples: [
      ...scanned
        .filter((item) => item.given)
        .toSorted((a, b) => (a.given ?? 0) - (b.given ?? 0))
        .map((item) => toSample(item, 'given')),
      ...picked.map((item) => toSample(item, 'picked')),
    ],
    sample_errors: sampleErrors,
  };
}

/** A plain .md file name from the renderer's suggestion: no folders, no characters Windows refuses. */
export function surveyFileName(name: string): string {
  const base = Array.from(path.posix.basename(name.replace(/\\/g, '/')))
    .map((char) => (char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char) ? '_' : char))
    .join('')
    .trim()
    .slice(0, 120);
  const stem = base.replace(/\.md$/i, '') || 'plane-template-survey';
  return `${stem}.md`;
}
