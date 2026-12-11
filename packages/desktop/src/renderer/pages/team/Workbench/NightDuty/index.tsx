/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Alert, Badge, Button, Divider, Drawer, Message, Popconfirm, Spin, Tooltip } from '@arco-design/web-react';
import { Moon } from '@renderer/components/icons';
import { useTranslation } from 'react-i18next';
import { ipcBridge } from '@/common';
import NightReport from './NightReport';
import NightStartPanel from './NightStartPanel';
import { markReportSeen, nightError, reportSeen } from './nightModel';
import { useNightDuty } from './useNightDuty';

const K = 'team.workbench.night';

/**
 * Night duty of a workbench's team: the header button, and a drawer to start a night, follow it,
 * end it early and read the morning report.
 */
export default function NightDutyEntry({
  team_id,
  onOpenTeam,
  buttonClassName,
  labelClassName,
}: {
  team_id: string;
  onOpenTeam: () => void;
  buttonClassName?: string;
  labelClassName?: string;
}) {
  const { t } = useTranslation();
  const { status, loading, error, refresh } = useNightDuty(team_id);
  const [open, setOpen] = useState(false);
  const [ending, setEnding] = useState(false);
  const running = status?.running ?? null;
  const last = status?.last ?? null;
  const unseen = !running && last !== null && !reportSeen(last);

  const show = () => {
    setOpen(true);
    if (last && !running) markReportSeen(last);
    void refresh();
  };

  const endNow = async () => {
    setEnding(true);
    try {
      await ipcBridge.workbench.night.end.invoke({ team_id });
      Message.success(t(`${K}.report.endedNow`));
    } catch (failure) {
      Message.error(nightError(t, failure));
    } finally {
      setEnding(false);
      void refresh();
    }
  };

  const label = running ? t(`${K}.runningChip`, { until: running.until_label }) : t(`${K}.button`);

  return (
    <>
      <Tooltip content={label} mini>
        <Badge count={unseen ? 1 : 0} dot={unseen} offset={[-4, 4]}>
          <Button
            size='small'
            type={running ? 'primary' : 'secondary'}
            icon={<Moon theme='outline' size='14' fill='currentColor' />}
            aria-label={label}
            data-testid='night-duty-btn'
            data-running={running ? 'true' : 'false'}
            className={buttonClassName}
            onClick={show}
          >
            <span className={labelClassName}>{label}</span>
          </Button>
        </Badge>
      </Tooltip>
      <Drawer
        width={520}
        title={t(`${K}.title`)}
        visible={open}
        footer={null}
        onCancel={() => setOpen(false)}
        unmountOnExit
      >
        <div className='flex flex-col gap-14px' data-testid='night-drawer'>
          <div className='text-12px text-t-tertiary leading-20px'>{t(`${K}.intro`)}</div>
          {error !== null && <Alert type='error' content={nightError(t, error)} />}
          {loading && !status ? (
            <Spin className='block mx-auto my-24px' size={20} />
          ) : running ? (
            <>
              <NightReport record={running} onChange={() => void refresh()} onOpenTeam={onOpenTeam} />
              <Popconfirm title={t(`${K}.report.endConfirm`)} onOk={() => void endNow()}>
                <Button status='warning' loading={ending} data-testid='night-end-btn'>
                  {t(`${K}.report.endNow`)}
                </Button>
              </Popconfirm>
            </>
          ) : status ? (
            <>
              <NightStartPanel team_id={team_id} ready={status.ready} onChanged={() => void refresh()} />
              {last && (
                <>
                  <Divider orientation='left'>{t(`${K}.report.last`)}</Divider>
                  <NightReport
                    record={last}
                    onChange={() => void refresh()}
                    onOpenTeam={() => {
                      setOpen(false);
                      onOpenTeam();
                    }}
                  />
                </>
              )}
            </>
          ) : null}
        </div>
      </Drawer>
    </>
  );
}
