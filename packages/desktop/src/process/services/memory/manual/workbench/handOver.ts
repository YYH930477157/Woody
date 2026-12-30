/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * A manual the user asks for in a chat is written just like one started in the workbench: the expert
 * hands the job over with `manual_run` write, and Woody deals out the pieces, checks them and builds
 * the file. The expert only tells the user, now and when it is finished.
 */

import path from 'path';
import { z } from 'zod';
import type { TTeam } from '@/common/types/team/teamTypes';
import { BUILTIN_LANGUAGES, DOC_EXPERT_ID, type BuiltinLanguage } from '@/common/types/todo/docStandards';
import { namedFor, partName, type ManualArea, type ManualNotice } from '@/common/types/todo/manualRun';
import { sameFolder } from '@process/services/todo/workbenchInfo';
import type { Translate } from '../confirmation';
import { CALL_NEXT, type ManualRequest, type ManualService, type Reply } from '../index';
import type { ManualDriveService } from './drive';

export type HandOverOptions = {
  manual: Pick<ManualService, 'answer' | 'view' | 'listInfo' | 'builds' | 'wish'>;
  drive: Pick<ManualDriveService, 'start' | 'state'>;
  teams: () => Promise<TTeam[]>;
  /** Whether an agent is answering in this chat. */
  isBusy: (conversation_id: string) => Promise<boolean>;
  /** Excel files among the requirement documents of a team, the newest first. */
  lists: (team_id: string) => Promise<string[]>;
  /** The areas the checklists know, and those that names mean. */
  areas: () => ManualArea[];
  meant: (names: readonly string[]) => string[];
  /** Of the built-in template; undefined with a template of the user, which has a language of its own. */
  language: () => BuiltinLanguage | undefined;
  /** Where a manual of this team goes unless somebody says otherwise. */
  output: (team: TTeam, language?: BuiltinLanguage) => Promise<string>;
  /** Writes to a member of a team as the user does. */
  tell: (team_id: string, slot_id: string, text: string) => Promise<void>;
  t: Translate;
};

const KEY = 'team.workbench.docs.manualDrive';
/** Given as list when the manual is not to follow the one there is, or as build when none fits. */
const NONE = /^(?:none|no|code)$/i;

const writeSchema = z.object({
  modules: z.array(z.string().trim().min(1).max(100)).max(40).default([]),
  types: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
  language: z.enum(BUILTIN_LANGUAGES).optional(),
  output: z.string().trim().max(1024).optional(),
  build: z.string().trim().max(1024).optional(),
  wishes: z.string().trim().max(4000).optional(),
  /** What is to be different in the manual there is. */
  change: z.string().trim().max(4000).optional(),
  /** Puts the modules in the finished manual instead of a file of their own. */
  add: z.boolean().default(false),
});

const isSame = (a: readonly string[], b: readonly string[]): boolean => {
  const [left, right] = [a, b].map((names) => new Set(names.map((name) => name.toLowerCase())));
  return left.size === right.size && [...left].every((name) => right.has(name));
};
const refused = (text: string): Reply => ({ text, error: true });

export function createHandOver(options: HandOverOptions) {
  const { manual, drive, teams, isBusy, lists, areas, meant, tell, t } = options;
  /** Experts whose chat hears when the manual is finished, by team. */
  const waiting = new Map<string, string>();

  /** The documentation expert who asks: of several workbenches on one project, the one that is at work. */
  const expertFor = async (workspace: string) => {
    const experts = (await teams()).flatMap((team) => {
      const member = team.assistants.find(({ assistant_id }) => assistant_id === DOC_EXPERT_ID);
      return member?.conversation_id && sameFolder(team.workspace, workspace) ? [{ team, member }] : [];
    });
    if (experts.length < 2) return experts[0];
    const busy = await Promise.all(experts.map(({ member }) => isBusy(member.conversation_id).catch(() => false)));
    return experts[Math.max(busy.indexOf(true), 0)];
  };

  /** The newest requirement list among the documents of a team; empty when there is none. */
  const listOf = async (team_id: string): Promise<string> => {
    for (const file of await lists(team_id)) {
      // oxlint-disable-next-line no-await-in-loop -- the first that can be read is taken
      const info = await manual.listInfo(file).catch((): null => null);
      if (info) return file;
    }
    return '';
  };

  const told = (team_id: string, slot_id: string, what: string[]): Reply => {
    waiting.set(team_id, slot_id);
    return {
      text: [
        ...what,
        `Woody deals out the work now, piece by piece in chats of their own: every answer is checked against the code, a second reader looks at every chapter, and the Word file is built at the end. The user sees how far it is on the "${t('team.workbench.tabs.docs')}" tab of the workbench and is told when it is finished; you get a message here then.`,
        'Tell whoever asked in two or three sentences: what is being written, in which language, where the file goes, and that nobody has to wait or answer anything. Then end your turn. Write no manual yourself, and do not call manual_run again for this.',
      ].join('\n'),
    };
  };

  /** What an agent began on its own, brought to new code or new decisions, goes on in the same way. */
  const goOn = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const reply = await manual.answer(workspace, request);
    const isOver = drive.state(workspace)?.state !== 'running' && !reply.error;
    const expert = isOver ? await expertFor(workspace) : undefined;
    if (!expert) return reply;
    drive.start(expert.team.id, workspace);
    return told(expert.team.id, expert.member.slot_id, [reply.text.replace(CALL_NEXT, '').trim()]);
  };

  const write = async (workspace: string, request: ManualRequest): Promise<Reply> => {
    const parsed = writeSchema.safeParse(request.data ?? {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => `${issue.path.join('.') || 'data'}: ${issue.message}`);
      return refused(
        `data: ${issues.join('; ')}. All of it can be left out: {"modules": ["<area the user wants>"], "language": "zh" or "en", "types": [], "output": "<full path>.docx", "build": "<target>", "wishes": "<what else the user asked for>", "change": "<what to write otherwise in the manual there is>", "add": true to put the modules in the finished manual}.`
      );
    }
    const expert = await expertFor(workspace);
    if (!expert) {
      return refused(
        'No workbench with a documentation expert has this project folder, so Woody cannot deal out the work. Do it yourself with this tool: next when a manual is in work, else survey (with list when there is a requirement list), start, and then next and submit until it reports the finished file.'
      );
    }
    const { team, member } = expert;
    const running = drive.state(workspace);
    if (running?.state === 'running')
      return told(team.id, member.slot_id, [
        'A manual of this project is being written already. When you were given a unit of it, go on with that: next and submit.',
      ]);

    const { types, build, change, add } = parsed.data;
    const run = await manual.view(workspace);
    if (change && run) {
      const about = await manual.wish(workspace, parsed.data.modules, change);
      if (about.length === 0) {
        const has = run.chapters.map(({ title }) => title).join(', ');
        return refused(`No chapter about that is written${has ? `; there are: ${has}` : ' yet'}. Nothing is changed.`);
      }
      drive.start(team.id, workspace);
      return told(team.id, member.slot_id, [
        `Written again with that wish: ${about.join(', ')}. The other chapters stay. The file is ${path.basename(run.output)} as before; one that the user changed by hand stays, with the new one beside it.`,
      ]);
    }
    const wishes = [parsed.data.wishes, change].filter(Boolean).join('\n');
    const given = request.list ?? '';
    const list = NONE.test(given) ? '' : given ? path.resolve(workspace, given) : await listOf(team.id);
    const info = list ? await manual.listInfo(list).catch((): null => null) : null;
    if (list && !info) return refused(`${list} cannot be read as a requirement list. Leave list out, or give "none".`);
    const modules = info ? parsed.data.modules : meant(parsed.data.modules);
    const strange = info
      ? modules.filter((name) => !info.names.some((known) => known.toLowerCase() === name.toLowerCase()))
      : [];
    if (strange.length) {
      return refused(
        `The requirement list ${path.basename(list)} has no module ${strange.join(', ')}. Give modules by its names: ${info!.names.join(', ')}. Or give list "none" to write from the code alone.`
      );
    }
    if (run && !run.built && !request.restart) {
      if (modules.length === 0 || isSame(modules, run.only)) {
        drive.start(team.id, workspace);
        return told(team.id, member.slot_id, [`It goes on with the manual that was not finished: ${run.output}.`]);
      }
      return refused(
        `Another manual is not finished yet: ${run.only.length ? run.only.join(', ') : 'the whole one'}, ${run.output}. Ask the user whether to finish that one first (write without data) or to give it up for the new one (write with this data and restart: true).`
      );
    }
    const { current, choices } = await manual.builds(workspace);
    const isWithout = NONE.test(build ?? '');
    if (build && !isWithout && !choices.includes(build))
      return refused(`There is no build "${build}"; give one of ${choices.join('; ') || 'none: leave it out'}.`);

    const standard = options.language();
    const language = standard ? (parsed.data.language ?? standard) : undefined;
    // What was checked and written before still holds, unless it was for another language or without this list.
    const same =
      run && !request.restart && Boolean(run.list) === Boolean(list) && (run.language ?? undefined) === language
        ? run
        : null;
    if (same && same.only.length === 0 && modules.length > 0) {
      return refused(
        `The whole manual is there already, ${same.built!.file}, and has ${modules.join(', ')} too. Write without modules brings it to the code as it is now; with change it writes chapters otherwise. For a file of its own about ${modules.join(', ')}, ask the user first: the next version of the whole manual then has to be checked from the beginning (write with this data and restart: true).`
      );
    }
    const added = modules.filter((name) => !same?.only.some((known) => known.toLowerCase() === name.toLowerCase()));
    // Another module is a manual of its own, unless the user wants it in the one there is.
    const before = same && (added.length === 0 || add) ? same : null;
    const chosen = before && modules.length ? [...before.only, ...added] : modules;
    // The file is named in the language of the manual, whatever that of the app is.
    const called = (name: string) => {
      const area = info || !language ? undefined : areas().find((entry) => entry.name === name);
      return area ? area.called[language!] : name;
    };
    const proposed = await options.output(team, language);
    const wanted = parsed.data.output;
    if (wanted && !(path.isAbsolute(wanted) && /\.docx$/i.test(wanted)))
      return refused('output: give a full path ending in .docx, or leave it out.');
    const output = wanted || (chosen.length ? namedFor(proposed, partName(t, chosen.map(called), language)) : proposed);
    if (before) {
      const more = modules.length ? added : before.only.length ? 'all' : [];
      const data = {
        output,
        ...(more.length ? { add: more } : {}),
        ...(build && !isWithout ? { build } : {}),
        ...(wishes ? { wishes } : {}),
      };
      const reply = await goOn(workspace, { op: 'update', ...(list ? { list } : {}), data });
      const note =
        'This goes on from the finished manual: only what changed or was added is checked and written. When the user wants all of it from the beginning, call write again with restart: true.';
      return reply.error ? reply : { text: `${note}\nFile: ${output}\n${reply.text}` };
    }
    // The one that asks can tell a product from a boot loader by its name; the user is not asked.
    if (!build && !current && choices.length > 1) {
      return refused(
        `Nothing is started yet: no build is configured, and the project has several targets. Call write again with the same data and as build the one that builds the product, for its most important model: not a boot loader, a test or a simulation. Choose by the names and by what the user said, without asking; "none" when you cannot tell. One of: ${choices.join('; ')}.`
      );
    }
    const target = isWithout ? undefined : (build ?? (current ? undefined : choices[0]));
    drive.start(team.id, workspace, {
      list,
      types,
      ...(modules.length ? { modules } : {}),
      output,
      review: true,
      ...(target ? { build: target } : {}),
      ...(language ? { language } : {}),
      ...(run ? { restart: true } : {}),
      ...(wishes ? { wishes } : {}),
    });
    return told(team.id, member.slot_id, [
      `Started: ${modules.length ? `only ${modules.join(', ')}` : 'the whole user manual'}, ${language ? `in ${language === 'zh' ? 'Chinese' : 'English'}` : 'in the language of the template'}.`,
      `File: ${output}`,
      ...(same
        ? [
            `The manual of ${same.only.join(', ')} stays as the file it is. When the user wants both in one, write with these modules and add: true instead.`,
          ]
        : []),
      list
        ? `It follows the requirement list ${path.basename(list)} and the code; where they differ the code holds.`
        : 'There is no requirement list, so it is written from the code alone, along the checklists of the document standards.',
      ...(target
        ? [`Checked against the build ${target}. Code that only other models have is marked with the model.`]
        : []),
      ...(target || current
        ? []
        : ['No build is configured, so nothing tells which code is compiled. Tell the user that too.']),
    ]);
  };

  return {
    /** Answers a call of the tool: a whole job goes to Woody, everything else to the manual itself. */
    async answer(workspace: string | undefined, request: ManualRequest): Promise<Reply> {
      if (!workspace || !path.isAbsolute(workspace) || !['write', 'update', 'decide'].includes(request.op))
        return manual.answer(workspace, request);
      try {
        return await (request.op === 'write' ? write : goOn)(workspace, request);
      } catch (error) {
        console.warn('[ManualRun] could not be handed over:', error);
        return refused(`manual_run could not do that: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    /** Tells the expert who handed a manual over that it is finished, so that they tell the user. */
    async ended(team_id: string, workspace: string, state: ManualNotice['state']): Promise<void> {
      const slot_id = waiting.get(team_id);
      // One that got stuck goes on once the user has looked.
      if (!slot_id || state !== 'done') return;
      waiting.delete(team_id);
      const run = await manual.view(workspace);
      const built = run?.built;
      if (!built) return;
      const { fresh, questions, list } = run;
      const toLookAt = [
        ...(fresh ? [t(`${KEY}.finished.fresh`, { count: fresh })] : []),
        ...(questions ? [t(`${KEY}.finished.${list ? 'questions' : 'questionsCode'}`, { count: questions })] : []),
      ];
      const points = [...toLookAt, ...built.problems, ...built.notes].map((point) => `- ${point}`);
      const text = [t(`${KEY}.finished.${points.length ? 'look' : 'done'}`, { file: built.file }), ...points];
      await tell(team_id, slot_id, text.join('\n'));
    },
  };
}
