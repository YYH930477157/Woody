/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { PlaneErrorCode, PlaneIssueKind, PlaneStateGroup } from './planeTypes';

/**
 * What Woody learns about one Plane deployment before it can fill the company's close templates:
 * its states, work item types, labels, field names and the structure of work item descriptions.
 * The user saves it as a file and sends it to the developer. It carries no titles, no description or
 * comment content, no people and no addresses: text that recurs across many work items (a
 * template's headings and prompts) is kept, any other text only as its length.
 */

export type PlaneSurveyEndpoint =
  | 'me'
  | 'members'
  | 'project_members'
  | 'projects'
  | 'states'
  | 'labels'
  | 'issues'
  | 'issue'
  | 'identifier'
  | 'comments'
  | 'issue_types'
  | 'issue_properties';

/** How one API endpoint answered: calls that worked, calls that failed and the first failure. */
export type PlaneSurveyProbe = {
  endpoint: PlaneSurveyEndpoint;
  ok: number;
  failed: number;
  error?: PlaneErrorCode;
  status?: number;
};

/** One line of rich text, with everything but template text hidden. */
export type PlaneSurveyBlock = {
  /** Structural elements from the outside in, e.g. "h3", "ul>li>p", "table>tr>td>p". */
  path: string;
  /** The whole line, when it is template text. */
  text?: string;
  /** The heading in front of the content, when only that part is template text. */
  lead?: string;
  /** Characters hidden. */
  hidden: number;
  bold?: boolean;
  images?: number;
  /** Table cell position, from 0. */
  row?: number;
  col?: number;
};

/** Template text found in the descriptions of one kind of work item. */
export type PlaneSurveyTemplateLine = {
  text: string;
  path: string;
  bold: boolean;
  /** It heads a line whose content follows on the same line. */
  lead: boolean;
  /** Work items of this kind whose description has it. */
  items: number;
  /** Typical line number in the description, from 0. */
  position: number;
};

export type PlaneSurveyKindStats = {
  /** Work items of this kind that were read. */
  items: number;
  /** Of these, the ones with a description. */
  described: number;
  lines: PlaneSurveyTemplateLine[];
};

export type PlaneSurveyType = {
  name: string;
  default: boolean;
  properties: { name: string; type: string; required: boolean; multi: boolean }[];
};

export type PlaneSurveyProject = {
  /** P1, P2, …: the name the report uses. */
  alias: string;
  /** The real name, shown on screen next to its alias; never written into the report. */
  name: string;
  states: { name: string; group: PlaneStateGroup; default: boolean }[];
  labels: string[];
  /** Null when this Plane has no work item types. */
  types: PlaneSurveyType[] | null;
  items: {
    total: number;
    mine: number;
    task: number;
    defect: number;
    /** Defects recognised by their type, and by a label. */
    by_type: number;
    by_label: number;
    groups: Partial<Record<PlaneStateGroup, number>>;
  };
  /** Its work items could not be read. */
  error?: PlaneErrorCode;
  /** A public project the user never joined: Plane lists it but refuses its contents, so it was not read. */
  not_member?: boolean;
};

/** A field of the work item objects this Plane returns: its name and value types, never a value. */
export type PlaneSurveyField = {
  key: string;
  types: string[];
  /** Work items where it has a value. */
  filled: number;
  /** Open-source Plane has it too. */
  standard: boolean;
  /** Field names inside an object value, for fields open-source Plane does not have. */
  nested?: string[];
};

export type PlaneSurveySample = {
  /** The user pointed at it, or Woody picked it as a typical description. */
  source: 'given' | 'picked';
  /** Its line in the user's list, from 1. */
  given?: number;
  project: string;
  kind: PlaneIssueKind;
  state: string | null;
  group: PlaneStateGroup | null;
  blocks: PlaneSurveyBlock[];
  /** The description's HTML with hidden text as [length] and no links, sources or ids. */
  html: string;
  truncated: boolean;
  /** Latest comments of a given sample, hidden the same way; null when they could not be read. */
  comments?: PlaneSurveyBlock[][] | null;
};

export type PlaneSurvey = {
  connection: string;
  collected_at: number;
  app_version: string;
  /** Whether work items live under /issues/ or /work-items/. */
  issue_path: 'issues' | 'work-items';
  /** Where descriptions came from: the work item lists, one request per item, or nowhere. */
  description_source: 'list' | 'detail' | 'none';
  /** Text recurring in at least this many work items counts as template text. */
  min_repeat: number;
  probes: PlaneSurveyProbe[];
  projects: PlaneSurveyProject[];
  fields: PlaneSurveyField[];
  /** Work items the field statistics come from. */
  field_items: number;
  template: Record<PlaneIssueKind, PlaneSurveyKindStats>;
  samples: PlaneSurveySample[];
  /** Samples the user listed that could not be read, by their line. */
  sample_errors: { given: number; error: PlaneErrorCode }[];
};
