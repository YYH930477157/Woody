/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import type { TeamAssistant, TTeam } from '@/common/types/team/teamTypes';
import { DOC_EXPERT_ID } from '@/common/types/todo/docStandards';
import { resolveDefaultTeamAgentModel } from '../components/teamCreateModelResolver';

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
