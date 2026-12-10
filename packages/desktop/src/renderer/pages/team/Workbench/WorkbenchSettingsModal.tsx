/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { InputTag, Message, Modal } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { useSWRConfig } from 'swr';
import { ipcBridge } from '@/common';
import { WORKBENCH_ALIASES_LIMIT, type WorkbenchPlaneProject } from '@/common/types/todo/workbench';
import {
  useWorkbenches,
  WORKBENCH_SETTINGS_KEY,
  type WorkbenchEntry,
} from '@renderer/pages/todo/workbench/useWorkbenches';
import { RequirementsFolder } from './DocsTab';
import PlaneProjectsField from './PlaneProjectsField';

/**
 * Which todos belong to the workbench (its project names and bound Plane projects) and where its
 * requirement documents are.
 */
export default function WorkbenchSettingsModal({
  workbench,
  visible,
  onClose,
}: {
  workbench: WorkbenchEntry;
  visible: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { mutate } = useSWRConfig();
  const [aliases, setAliases] = useState<string[]>(workbench.settings.aliases);
  const [planeProjects, setPlaneProjects] = useState<WorkbenchPlaneProject[]>(workbench.plane_projects);
  const [saving, setSaving] = useState(false);
  const saved = useRef(workbench);
  saved.current = workbench;
  const { workbenches } = useWorkbenches(visible);
  const others = useMemo(
    () => workbenches.filter((entry) => entry.team.id !== workbench.team.id),
    [workbenches, workbench.team.id]
  );

  // Only opening the dialog resets it: choosing the requirement folder saves at once and reloads the
  // settings, which must not drop aliases typed but not saved yet.
  useEffect(() => {
    if (!visible) return;
    setAliases(saved.current.settings.aliases);
    setPlaneProjects(saved.current.plane_projects);
  }, [visible]);

  const save = async () => {
    setSaving(true);
    try {
      await ipcBridge.workbench.save.invoke({
        team_id: workbench.team.id,
        aliases,
        plane_projects: planeProjects,
        name: workbench.team.name,
      });
      await mutate(WORKBENCH_SETTINGS_KEY);
      Message.success(t('team.workbench.settings.saved'));
      onClose();
    } catch (error) {
      console.error('[Workbench] saving the settings failed:', error);
      Message.error(
        error instanceof Error && error.message === 'workbench.planeProjectTaken'
          ? t('team.workbench.settings.planeTakenError')
          : t('team.workbench.saveFailed')
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={t('team.workbench.settings.title', { name: workbench.team.name })}
      visible={visible}
      onOk={() => void save()}
      onCancel={onClose}
      okText={t('team.workbench.settings.save')}
      cancelText={t('team.workbench.settings.cancel')}
      confirmLoading={saving}
      style={{ borderRadius: '12px', width: 560 }}
      alignCenter
      unmountOnExit
      getPopupContainer={() => document.body}
    >
      <div className='flex flex-col gap-18px'>
        <div className='flex flex-col gap-6px'>
          <div className='text-13px font-500 text-t-primary'>{t('team.workbench.settings.aliases')}</div>
          <InputTag
            value={aliases}
            onChange={(next: string[]) => setAliases(next.slice(0, WORKBENCH_ALIASES_LIMIT))}
            placeholder={t('team.workbench.settings.aliasesPlaceholder')}
            allowClear
            saveOnBlur
            data-testid='workbench-aliases'
          />
          <div className='text-12px leading-18px text-t-tertiary'>
            {t('team.workbench.settings.aliasesHint', { name: workbench.team.name })}
          </div>
        </div>
        <div className='flex flex-col gap-6px'>
          <div className='text-13px font-500 text-t-primary'>{t('team.workbench.settings.planeProjects')}</div>
          <PlaneProjectsField value={planeProjects} onChange={setPlaneProjects} others={others} />
          <div className='text-12px leading-18px text-t-tertiary'>{t('team.workbench.settings.planeProjectsHint')}</div>
        </div>
        <div className='flex flex-col gap-6px'>
          <div className='text-13px font-500 text-t-primary'>{t('team.workbench.settings.requirements')}</div>
          <RequirementsFolder workbench={workbench} />
          <div className='text-12px leading-18px text-t-tertiary'>{t('team.workbench.settings.requirementsHint')}</div>
        </div>
      </div>
    </Modal>
  );
}
