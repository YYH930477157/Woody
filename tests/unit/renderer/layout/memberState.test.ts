import { describe, expect, it } from 'vitest';
import type { ITeamSlotWork } from '@/common/types/team/teamTypes';
import { resolveMemberState } from '@/renderer/components/layout/Sider/TeamTree/memberState';

const blocked = (blocked_reason: ITeamSlotWork['blocked_reason']): ITeamSlotWork => ({
  slot_id: 'slot-1',
  role: 'teammate',
  state: 'blocked',
  queued_foreground_count: 1,
  queued_background_count: 0,
  active_turn_id: null,
  active_turn_started_at_ms: null,
  active_turn_elapsed_ms: null,
  active_turn_slow: null,
  active_turn_slow_threshold_ms: null,
  blocked_reason,
  team_run_id: null,
});

describe('resolveMemberState for a blocked slot', () => {
  it('shows a runtime that is still starting as working, not blocked', () => {
    expect(resolveMemberState({}, blocked('runtime_starting'), Date.now())).toEqual({
      kind: 'working',
      elapsedMinutes: null,
    });
  });

  it('shows a slot being removed as idle', () => {
    expect(resolveMemberState({}, blocked('removing'), Date.now())).toEqual({ kind: 'idle' });
  });

  it.each(['runtime_failed', 'session_stopped', null] as const)('shows %s as blocked', (reason) => {
    expect(resolveMemberState({}, blocked(reason), Date.now())).toEqual({ kind: 'blocked' });
  });

  it('still puts a waiting question above a starting runtime', () => {
    expect(resolveMemberState({}, blocked('runtime_starting'), Date.now(), true)).toEqual({ kind: 'needs_you' });
  });
});
