import { describe, expect, it } from 'vitest';
import { buildExpertTeamRoles } from '@/renderer/pages/team/WorkflowPresets/ModuleExperts/expertRules';

const plan = {
  experts: [
    {
      id: 'sensor',
      name: 'Sensor 专家',
      summary: 'Sensor sampling, limits and records',
      paths: ['src/sensor/sensor.c', 'src/sensor/sensor.h'],
    },
    {
      id: 'ui',
      name: 'UI 专家',
      summary: 'Screens and rendering',
      paths: ['src/ui/ui.c', 'src/ui/lcd_*'],
    },
  ],
  shared: ['src/tasks.c'],
  labels: { dispatcher: '总管', verifier: '验证员' },
  knowledge: '.woody',
};

describe('module expert team roles', () => {
  it('puts the dispatcher first, then one role per expert, then the verifier', () => {
    expect(buildExpertTeamRoles(plan).map((role) => role.name)).toEqual(['总管', 'Sensor 专家', 'UI 专家', '验证员']);
  });

  it('gives only the verifier the in-app browser, to look without changing anything', () => {
    const roles = buildExpertTeamRoles(plan);
    expect(roles.filter((role) => role.browser).map((role) => role.name)).toEqual(['验证员']);
    const verifier = roles.at(-1)!;
    expect(verifier.rules).toContain('check it in the in-app browser');
    expect(verifier.rules).toContain('woody-website-login');
    expect(verifier.rules).toContain('do not submit forms or change data there');
  });

  it('gives the dispatcher the routing table, the confirmation step and the dispatch order', () => {
    const [dispatcher] = buildExpertTeamRoles(plan);
    expect(dispatcher.rules).toContain('Woody module expert team contract (v2)');
    expect(dispatcher.rules).toContain('The module work is the experts’');
    // The dispatcher may add small glue itself, never builds, and hands its changes to the verifier.
    expect(dispatcher.rules).toContain('Your own changes to project files are limited to small glue');
    expect(dispatcher.rules).toContain('do not build: the verifier builds the combined change');
    expect(dispatcher.rules).toContain(
      '- Sensor 专家 (id sensor): Sensor sampling, limits and records\n  Owns: src/sensor/sensor.c, src/sensor/sensor.h'
    );
    expect(dispatcher.rules).toContain(
      'for each goal name exactly one expert to edit them, unless it is your own small glue: src/tasks.c'
    );
    expect(dispatcher.rules).toContain('the longest entry wins');
    // The user confirms the requirement once; code changes and tests then need no confirmation.
    expect(dispatcher.rules).toContain('Confirm the requirement with the user; this is the only confirmation');
    expect(dispatcher.rules).toContain('run without asking the user again');
    expect(dispatcher.rules).toContain('4. Plan, without waiting for the user.');
    // A live lead took the answers to its questions as approval of a plan it never showed.
    expect(dispatcher.rules).toContain('or an answer to one of your other questions, as confirmation');
    expect(dispatcher.rules).toContain('There is no third round');
    // The engine records the confirmation and gates the tasks on it.
    expect(dispatcher.rules).toContain(
      'call team_ask_user once with confirm_requirements set to the requirement numbers'
    );
    expect(dispatcher.rules).toContain('the engine gives members no task for a requirement that is not confirmed');
    expect(dispatcher.rules).toContain('start the subject of every task for it with the number in brackets');
    expect(dispatcher.rules).toContain('Create them with kind "evaluate", so they do not count as rework.');
    expect(dispatcher.rules).toContain('past the team’s rework limit the engine refuses further tasks');
    expect(dispatcher.rules).toContain('dispatch the provider first');
    // A pre-created dependent task would wake its owner before the handoff exists.
    expect(dispatcher.rules).toContain('do not chain tasks with dependencies');
    expect(dispatcher.rules).toContain('at most two correction cycles');
    expect(dispatcher.rules).toContain('Read .woody/business.md and .woody/architecture.md when present');
  });

  it('keeps each expert to its own files and its feature card', () => {
    const sensor = buildExpertTeamRoles(plan)[1].rules;
    expect(sensor).toContain('You are Sensor 专家, the expert for the module "sensor"');
    expect(sensor).toContain('You own: src/sensor/sensor.c, src/sensor/sensor.h');
    expect(sensor).toContain('Edit only files you own');
    // Small fixes on the way are allowed and must be reported, so the owner and verifier see them.
    expect(sensor).toContain('you may make a small fix your task needs on the way');
    expect(sensor).toContain('List each such fix in your report');
    expect(sensor).toContain('.woody/features/sensor.md');
    expect(sensor).toContain('UI 专家 (src/ui/ui.c, src/ui/lcd_*)');
    expect(sensor).not.toContain('Sensor 专家 (src/');
    expect(sensor).toContain('Submit your complete handoff on your task with team_submit_handoff');
    expect(sensor).toContain('Do not also send the same report with the team message tool.');
  });

  it('has experts follow a precedent and the style of each file, and the verifier check both', () => {
    const [dispatcher, sensor, , verifier] = buildExpertTeamRoles(plan);
    expect(sensor.rules).toContain('Find the precedent: the existing feature most like the change');
    expect(sensor.rules).toContain('that list is the template for the change');
    expect(sensor.rules).toContain('"no precedent" with the approach you propose and why');
    expect(sensor.rules).toContain('Make a change the way its precedent does, in the same places.');
    // Each module has its own style; the project's naming rules apply to new files and modules.
    expect(sensor.rules).toContain('Write each file the way that file is already written');
    expect(sensor.rules).toContain(
      'In an existing module keep its own naming even where the project’s naming rules differ'
    );
    expect(sensor.rules).toContain('style and how the module is extended');
    expect(verifier.rules).toContain('Check each change against the precedent its expert named');
    expect(verifier.rules).toContain('or is a small change of the dispatcher listed in the task');
    expect(verifier.rules).toContain('new files follow the naming rules in the Change rules of architecture.md');
    expect(dispatcher.rules).toContain('9. Report to the user for acceptance: first every change with no precedent');
  });

  it('lets the verifier check ownership and interfaces without editing', () => {
    const verifier = buildExpertTeamRoles(plan)[3].rules;
    expect(verifier).toContain('You are the verifier (验证员)');
    expect(verifier).toContain('both sides of each interface agree');
    expect(verifier).toContain('Do not modify project files');
  });

  it('points a separate workspace at the knowledge folder of the chosen project', () => {
    const roles = buildExpertTeamRoles({ ...plan, knowledge: 'D:\\work\\project\\.woody' });
    expect(roles[1].rules).toContain('D:\\work\\project\\.woody/features/sensor.md');
    expect(roles[0].rules).toContain('Knowledge folder: D:\\work\\project\\.woody.');
  });

  it('needs at least one expert', () => {
    expect(() => buildExpertTeamRoles({ ...plan, experts: [] })).toThrow('at least one expert');
  });

  it('gives every expert the steps to learn its module and the generated part of its card', () => {
    const [dispatcher, sensor] = buildExpertTeamRoles(plan);
    expect(sensor).toBeDefined();
    expect(sensor.rules).toContain('Learning your module.');
    expect(sensor.rules).toContain('Do not change project code while you do it');
    expect(sensor.rules).toContain('never run index_repository');
    expect(sensor.rules).toContain('Load the woody-module-expert skill');
    expect(sensor.skills).toEqual(['woody-module-expert']);
    expect(dispatcher.skills).toEqual(['woody-meter-business']);
    expect(sensor.rules).toContain('look for callers the index misses with search_code');
    expect(sensor.rules).toContain('Write your part of .woody/features/sensor.md after the generated part');
    expect(sensor.rules).toContain(
      'report to the dispatcher once (with team_submit_handoff when working on a task, or with the team message tool when there is no task)'
    );
    expect(sensor.rules).toContain('never edit between the woody:generated markers');
    // Without codebase memory there is no brief to quote.
    expect(sensor.rules).not.toContain('Module brief from the code index');
    expect(dispatcher.rules).toContain('Changing .woody/experts.json is the user’s decision');
    expect(dispatcher.rules).toContain('keep exact v1 schema: top-level "version": 1');
    expect(dispatcher.rules).toContain('never call the index fine when an expert reported a problem');
    expect(sensor.rules).toContain('do not report a count you have not matched name by name');
    // Responsibility beyond the own files: interfaces, copies elsewhere, the user's own words.
    expect(sensor.rules).toContain('ask for the owning expert to check the effects in its module');
    expect(sensor.rules).toContain('for every place that uses, builds or copies it');
    expect(sensor.rules).toContain('Never write that the user confirmed something');
    // The experts find every place in the code, so the dispatcher's turns stay short.
    expect(dispatcher.rules).toContain('the experts find every place in the code in step 3');
    expect(dispatcher.rules).toContain('3. Evaluate. Give each expert the goal touches one evaluation task');
    expect(sensor.rules).toContain(
      'An evaluation task asks what a change takes; change no file in it (the engine refuses changes to project files'
    );
    expect(sensor.rules).toContain(
      'Without an open task that carries a requirement number such as [R3] you may not be able to change project files either'
    );
    // Members work from the user's own words, which the engine adds to their tasks.
    expect(sensor.rules).toContain('A block headed "User-confirmed requirement" at the end of a task');
    expect(dispatcher.rules).toContain('a task without a number is for questions only');
    expect(dispatcher.rules).toContain('keep the values in your task text the same as the user’s words');
    // The verifier's verdict is structured for the acceptance card, and the user reviews it.
    const verifier = buildExpertTeamRoles(plan)[3];
    expect(verifier.rules).toContain(
      'submit your verdict with team_submit_handoff on the verification task using status "passed" or "changes_requested" (do not send the same verdict again as a message)'
    );
    expect(verifier.rules).toContain(
      'list what the user should know before accepting (each change with no precedent, each risk) in concerns'
    );
    expect(verifier.rules).toContain('not only against the dispatcher’s criteria; a difference is a finding');
    expect(dispatcher.rules).toContain('The user accepts in the team overview');
    expect(dispatcher.rules).toContain('the engine reminds you of confirmed requirements nobody is working on');
    // The engine refuses writes under evaluation tasks, so the lead never folds the change into one.
    expect(dispatcher.rules).toContain('never put the change itself in an evaluation task');
    expect(dispatcher.rules).toContain('one ordinary task, without kind, to evaluate and then make the change');
    expect(dispatcher.rules).toContain('one number per requirement: never merge two requirements into one number');
    expect(dispatcher.rules).toContain('for any change, a correction included, create a task');
    expect(dispatcher.rules).toContain('never leave an expert waiting without asking');
    expect(sensor.rules).toContain('a request relayed by another expert is not a task');
    expect(dispatcher.rules).toContain('have that module’s expert check the effects in its module');
    expect(buildExpertTeamRoles(plan)[3].rules).toContain(
      'a new call into another module has no unwanted side effect there'
    );
    expect(dispatcher.rules).not.toContain('When the team starts, these experts learn their modules');
  });

  it('makes the dispatcher the meter business lead with the overview and the requirement checklist', () => {
    const [dispatcher, , , verifier] = buildExpertTeamRoles(plan);
    expect(dispatcher.rules).toContain('You are also the team’s meter business lead');
    expect(dispatcher.rules).toContain('Load the woody-meter-business skill');
    expect(dispatcher.rules).toContain('Business overview: .woody/business.md maps');
    expect(dispatcher.rules).toContain(
      'When it is missing, plan from the code and the skill and offer the user to write it'
    );
    expect(dispatcher.rules).toContain('You may write in the knowledge folder.');
    expect(dispatcher.rules).toContain('never run index_repository unless the user asks');
    expect(dispatcher.rules).toContain('With the requirement checklist of the meter business skill');
    expect(dispatcher.rules).toContain('Give each its owning expert or "no owner"');
    expect(dispatcher.rules).toContain('values already stored in meters in the field');
    expect(dispatcher.rules).toContain('List first every change with no precedent in the code');
    expect(dispatcher.rules).toContain('the acceptance criteria and the business functions the goal touches');
    expect(verifier.rules).toContain('check each one in the combined change');
  });

  it('makes the dispatcher read requirement tables by header and check verdicts before reporting them', () => {
    const [dispatcher, expert] = buildExpertTeamRoles(plan);
    expect(dispatcher.rules).toContain('prints every data row as `header name = value` pairs');
    expect(dispatcher.rules).toContain('never index columns by number or assume their order');
    expect(dispatcher.rules).toContain('a garbled or failed printout means the table is not read yet');
    expect(dispatcher.rules).toContain('put the column names to judge by in each expert task');
    // Two live runs wrote summary counts that did not match the verdict table.
    expect(dispatcher.rules).toContain('only after the verdict table is written, by counting its rows one by one');
    expect(expert.rules).not.toContain('Checking expert verdicts is the verifier’s job');
  });

  it('handles several requirements as one numbered batch with one confirmation', () => {
    const [dispatcher, expert] = buildExpertTeamRoles(plan);
    // The user may send four or five feature requirements at once.
    expect(dispatcher.rules).toContain('Several requirements at once');
    expect(dispatcher.rules).toContain('Number them with the next free numbers in the order given');
    expect(dispatcher.rules).toContain('confirm_requirements listing all their numbers');
    expect(dispatcher.rules).toContain('Confirm the batch in one round of step 2');
    expect(dispatcher.rules).toContain('The user may hold back some requirements in the text answer');
    expect(dispatcher.rules).toContain('Evaluate per expert, not per requirement');
    expect(dispatcher.rules).toContain('Dispatch per expert, not per requirement');
    expect(dispatcher.rules).toContain(
      'Keep at most three team members (experts and the verifier) working at the same time'
    );
    expect(dispatcher.rules).toContain('Verify per requirement');
    // A real lead polled for reports inside one long turn while the user's messages waited.
    expect(dispatcher.rules).toContain('After you dispatch, end your turn and let the reports wake you');
    // A reminder made the profile expert report twice in the real batch run.
    expect(dispatcher.rules).toContain('Do not message an expert while it works on its task');
    // A product question went to an expert, which decided it on its own.
    expect(dispatcher.rules).toContain('goes to the user, not to an expert: experts do not decide requirements');
    // Two verifier cycles were spent on old values left in the cards and business.md.
    expect(dispatcher.rules).toContain('needs no new verifier task');
    expect(expert.rules).toContain('search the knowledge folder for the old values and names you changed');
    expect(dispatcher.rules).toContain('When a requirement passes verification, tell the user in a short note');
    expect(dispatcher.rules).not.toContain('Do not start a second goal without user direction.');
    expect(expert.rules).toContain('send one report with a section per requirement number');
  });

  it('hands verdict checks to the verifier so the dispatcher stays free', () => {
    const roles = buildExpertTeamRoles(plan);
    const dispatcher = roles[0];
    const verifier = roles[roles.length - 1];
    // The dispatcher's own searches made its turns long and reports queued behind it.
    expect(dispatcher.rules).toContain('Checking expert verdicts is the verifier’s job, not yours');
    expect(dispatcher.rules).toContain('give the verifier one check task with all of them at once');
    expect(dispatcher.rules).toContain('every report that contradicts itself');
    expect(dispatcher.rules).toContain('give each such verdict the verifier’s "Checked" mark');
    expect(dispatcher.rules).not.toContain('checking is your own job');
    expect(verifier.rules).toContain('Checking verdicts: check every verdict in the task in the source yourself');
    expect(verifier.rules).toContain('including the set handlers of the protocol objects');
    expect(verifier.rules).toContain('code that is compiled out does not count');
    expect(verifier.rules).toContain(
      'Submit all results of the task in one team_submit_handoff call when you are done'
    );
    expect(verifier.rules).toContain('Never send findings one at a time.');
  });

  it('has experts verify in the source and send only finished conclusions', () => {
    const expert = buildExpertTeamRoles(plan)[1];
    // Unchecked, piecemeal messages kept the dispatcher and the verifier busy.
    expect(expert.rules).toContain('Verify before you send.');
    expect(expert.rules).toContain('carries finished, checked conclusions only');
    expect(expert.rules).toContain('not from the card, the brief or memory');
    expect(expert.rules).toContain('marked "unverified" with what you checked and what is missing');
    expect(expert.rules).toContain('Do not message to think aloud, to report progress or to ask for a second look.');
    expect(expert.rules).toContain('check it again in the source before you answer');
    expect(expert.rules).toContain('using the card only as a map');
    expect(expert.rules).toContain(
      'send it to the dispatcher in one message, ask for the owning expert to check the effects in its module, and end your turn'
    );
  });

  it('has a learning expert build its card first and report risks together at the end', () => {
    const roles = buildExpertTeamRoles({ ...plan, onboarding: ['sensor'] });
    const [dispatcher, expert] = roles;
    // Risks sent one at a time during onboarding blocked the dispatcher.
    expect(expert.rules).toContain('The aim of this pass is your feature card: build it first.');
    expect(expert.rules).toContain('Risks found while learning');
    expect(expert.rules).toContain(
      'Only after the whole module is reviewed and the card is written, report to the dispatcher once (with team_submit_handoff when working on a task, or with the team message tool when there is no task)'
    );
    expect(dispatcher.rules).toContain('do not ask it for progress meanwhile');
    expect(dispatcher.rules).toContain('every risk, index problem and file list suggestion');
  });

  it('keeps experts to one report per turn and the dispatcher from acknowledging reports', () => {
    const [dispatcher, expert] = buildExpertTeamRoles(plan);
    // Split reports and acknowledgements made the experts and the dispatcher trade four or five rounds.
    expect(expert.rules).toContain(
      'Report once per task: put everything in that one team_submit_handoff call when done.'
    );
    expect(expert.rules).toContain('never answer an acknowledgement');
    expect(dispatcher.rules).toContain('An expert’s report needs no reply');
    expect(dispatcher.rules).not.toContain('Report once per task');
  });

  it('asks the dispatcher to write the overview only when Woody kicks it off', () => {
    expect(buildExpertTeamRoles(plan)[0].rules).not.toContain('learn the project’s meter business');
    const rules = buildExpertTeamRoles({ ...plan, businessOnboarding: true, onboarding: [] })[0].rules;
    expect(rules).toContain(
      'When the team starts, the user asks you to learn the project’s meter business and write .woody/business.md'
    );
  });

  it('has the dispatcher write the overview after the experts learning their modules, from their cards', () => {
    const rules = buildExpertTeamRoles({ ...plan, businessOnboarding: true, onboarding: ['sensor'] })[0].rules;
    // Started together, the expert reports queued behind the dispatcher's long reading turn.
    expect(rules).toContain(
      'the experts learn their modules first; once they are done, the user asks you to learn the project’s meter business and write .woody/business.md'
    );
    expect(rules).toContain('Start from their reports and the cards they completed');
    expect(rules).toContain('these experts learn their modules and then report to you: Sensor 专家.');
  });

  it('quotes each expert’s brief and tells the dispatcher who learns its module first', () => {
    const issues = { partial: 0, unusable: 1, changed: 2, missingFunctions: 3, missingGlobals: 0, unmatched: 1 };
    const roles = buildExpertTeamRoles({
      ...plan,
      briefs: {
        sensor: {
          state: 'stale',
          digest: {
            files: 2,
            entries: ['task vSensorTask', 'secondList #2 SENSOR_Second (if defined(FAST))'],
            provides: [{ name: 'SENSOR_Read', callers: ['UI 专家', 'shared'] }],
            writtenOutside: [],
            issues: { ...issues, drift: 2 },
          },
        },
        ui: {
          state: 'ready',
          digest: {
            files: 1,
            entries: [],
            provides: [],
            writtenOutside: [],
            issues: { ...issues, unusable: 0, changed: 0, missingFunctions: 0, unmatched: 0 },
          },
        },
      },
      onboarding: ['sensor'],
    });
    expect(roles[0].rules).toContain(
      'When the team starts, these experts learn their modules and then report to you: Sensor 专家. Do not give one of them a task that changes code before its report arrives'
    );
    expect(roles[1].rules).toContain(
      'Your card .woody/features/sensor.md when the team was created: your files changed after you last updated it; check it again.'
    );
    expect(roles[1].rules).toContain('- Scheduled: task vSensorTask; secondList #2 SENSOR_Second (if defined(FAST))');
    expect(roles[1].rules).toContain('- Called from outside: SENSOR_Read (by UI 专家, shared)');
    expect(roles[1].rules).not.toContain('Globals other files write');
    expect(roles[1].rules).toContain(
      '- Index check: 1 files the index could not parse, 2 files changed after the index, 3 functions missing from the index, 1 of your paths match no indexed file, 2 unowned files detected in your module.'
    );
    expect(roles[2].rules).toContain('- Index check: no problem recorded for your files.');
    // The verifier gets no brief.
    expect(roles[3].rules).not.toContain('Module brief');
  });

  it('surfaces external global writes, unindexed disk files and incomplete card sections in expert rules', () => {
    const roles = buildExpertTeamRoles({
      ...plan,
      briefs: {
        sensor: {
          state: 'ready',
          digest: {
            files: 2,
            entries: [],
            provides: [],
            writtenOutside: [],
            writesExternal: ['g_StatusWord'],
            missingSections: ['parameters', 'switches'],
            issues: {
              partial: 0,
              unusable: 0,
              changed: 0,
              missingFunctions: 0,
              missingGlobals: 0,
              unmatched: 0,
              unindexed: 2,
            },
          },
        },
      },
    });
    expect(roles[1].rules).toContain('- External globals this module writes: g_StatusWord');
    expect(roles[1].rules).toContain('- Incomplete card sections: parameters, switches.');
    expect(roles[1].rules).toContain('2 files on disk under your paths are not in the index');
    expect(roles[1].rules).toContain('Account for every .c and .h file you own');
  });

  it('reports task results with team_submit_handoff and creates kind "verify" tasks one requirement each', () => {
    const [dispatcher, expert, , verifier] = buildExpertTeamRoles(plan);
    expect(expert.rules).toContain('Report each task result with team_submit_handoff on that task');
    expect(expert.rules).toContain('Do not send the same report again as a message');
    expect(expert.rules).not.toContain('never with team_submit_handoff');
    expect(dispatcher.rules).toContain(
      'create one verification task with kind "verify" (one requirement per verification task)'
    );
    expect(dispatcher.rules).toContain('always one requirement per verification task');
    expect(dispatcher.rules).toContain('Reports arrive as structured handoffs ("[Handoff] ...")');
    expect(dispatcher.rules).toContain(
      'record it with team_submit_handoff on the verification task before assigning a correction'
    );
    expect(dispatcher.rules).not.toContain('share one verifier task');
    expect(verifier.rules).toContain(
      'submit your verdict with team_submit_handoff on the verification task using status "passed" or "changes_requested" (do not send the same verdict again as a message)'
    );
    expect(verifier.rules).not.toContain('send the dispatcher your result in one message with the team message tool');
  });
});
