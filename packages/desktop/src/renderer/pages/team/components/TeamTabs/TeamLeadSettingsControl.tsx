import { Button, Dropdown, Menu, Tooltip } from '@arco-design/web-react';
import { Switch } from '@renderer/components/icons';
import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TeamAssistant } from '@/common/types/team/teamTypes';
import type { LeadTransferBusyMember } from '../../utils/confirmLeadTransfer';
import TeamLeadTransferConfirmation from './TeamLeadTransferConfirmation';

type Props = {
  assistants: TeamAssistant[];
  disabled?: boolean;
  onSetLead: (slot_id: string, interruptBusy?: boolean, busyMembers?: LeadTransferBusyMember[]) => Promise<void>;
};

const TeamLeadSettingsControl: React.FC<Props> = ({ assistants, disabled = false, onSetLead }) => {
  const { t } = useTranslation();
  const currentLead = assistants.find((assistant) => assistant.role === 'leader');
  const teammates = assistants.filter((assistant) => assistant.role !== 'leader');
  const [pendingLeadTransfer, setPendingLeadTransfer] = useState<{
    slotId: string;
    currentLeadName: string;
    nextLeadName: string;
  } | null>(null);

  const menu = useMemo(
    () => (
      <Menu
        onClickMenuItem={(key) => {
          const nextLead = teammates.find((assistant) => assistant.slot_id === String(key));
          if (!currentLead || !nextLead || disabled) return;
          setPendingLeadTransfer({
            slotId: nextLead.slot_id,
            currentLeadName: currentLead.assistant_name,
            nextLeadName: nextLead.assistant_name,
          });
        }}
      >
        {teammates.map((assistant) => (
          <Menu.Item key={assistant.slot_id} disabled={disabled}>
            {t('team.leadTransfer.menuItem', {
              name: assistant.assistant_name,
              defaultValue: 'Make {{name}} the team lead',
            })}
          </Menu.Item>
        ))}
      </Menu>
    ),
    [currentLead, disabled, setPendingLeadTransfer, t, teammates]
  );

  if (!currentLead || teammates.length === 0) return null;

  const actionLabel = t('team.leadTransfer.settingsAction', { defaultValue: 'Change team lead' });

  return (
    <>
      <Dropdown trigger='click' droplist={menu} position='br' disabled={disabled}>
        <Tooltip content={actionLabel} mini>
          <Button
            type='text'
            size='small'
            disabled={disabled}
            icon={<Switch theme='outline' size='16' fill='currentColor' />}
            aria-label={actionLabel}
            data-testid='team-lead-settings-entry'
          />
        </Tooltip>
      </Dropdown>
      {pendingLeadTransfer && (
        <TeamLeadTransferConfirmation
          visible
          currentLeadName={pendingLeadTransfer.currentLeadName}
          nextLeadName={pendingLeadTransfer.nextLeadName}
          onCancel={() => setPendingLeadTransfer(null)}
          onConfirm={(interruptBusy, busyMembers) => onSetLead(pendingLeadTransfer.slotId, interruptBusy, busyMembers)}
        />
      )}
    </>
  );
};

export default TeamLeadSettingsControl;
