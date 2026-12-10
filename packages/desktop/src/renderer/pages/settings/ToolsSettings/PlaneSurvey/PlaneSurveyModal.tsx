/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Input, Modal, Spin } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { plane, shell } from '@/common/adapter/ipcBridge';
import type { PlaneConnectionView } from '@/common/types/todo/planeTypes';
import type { PlaneSurvey } from '@/common/types/todo/planeSurvey';
import { planeErrorKey } from '@/renderer/pages/todo/plane/planeErrors';
import { surveyReport, surveyTime } from './surveyReport';

const SAMPLES_MAX = 10;

/** The lines of the samples box that name a work item, at most ten. */
export const sampleLines = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, SAMPLES_MAX);

/**
 * Collect how a Plane is set up for its close templates, show the file that comes out of it and
 * save it, so the user can send it to the developer. The file is shown in full before it is saved.
 */
export default function PlaneSurveyModal({
  connection,
  onClose,
}: {
  connection: PlaneConnectionView | undefined;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [samples, setSamples] = useState('');
  const [collecting, setCollecting] = useState(false);
  const [survey, setSurvey] = useState<PlaneSurvey>();
  const [errorKey, setErrorKey] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [savedPath, setSavedPath] = useState<string>();
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const report = survey ? surveyReport(survey, t) : '';

  const collect = async () => {
    if (!connection) return;
    setCollecting(true);
    setErrorKey(undefined);
    setSavedPath(undefined);
    try {
      const result = await plane.survey.invoke({ id: connection.id, samples: sampleLines(samples) });
      if (mounted.current) setSurvey(result);
    } catch (error) {
      if (mounted.current) setErrorKey(planeErrorKey(error));
    } finally {
      if (mounted.current) setCollecting(false);
    }
  };

  const save = async () => {
    if (!survey) return;
    setSaving(true);
    setErrorKey(undefined);
    try {
      const date = surveyTime(survey.collected_at).slice(0, 10).replace(/-/g, '');
      const path = await plane.saveSurvey.invoke({
        text: report,
        name: t('settings.plane.survey.fileName', { date }),
      });
      if (mounted.current && path) setSavedPath(path);
    } catch (error) {
      if (mounted.current) setErrorKey(planeErrorKey(error));
    } finally {
      if (mounted.current) setSaving(false);
    }
  };

  const sampleCount = sampleLines(samples).length;

  return (
    <Modal
      visible={Boolean(connection)}
      title={t('settings.plane.survey.title', { name: connection?.name ?? '' })}
      onCancel={onClose}
      maskClosable={false}
      unmountOnExit
      style={{ width: 760, maxWidth: 'calc(100vw - 32px)' }}
      footer={
        <div className='flex items-center justify-end gap-8px'>
          <Button onClick={onClose}>{t('common.close')}</Button>
          <Button type={survey ? 'secondary' : 'primary'} loading={collecting} onClick={collect}>
            {survey ? t('settings.plane.survey.again') : t('settings.plane.survey.start')}
          </Button>
          {survey && (
            <Button type='primary' loading={saving} disabled={collecting} onClick={save}>
              {t('settings.plane.survey.save')}
            </Button>
          )}
        </div>
      }
    >
      <div className='flex flex-col gap-14px' data-testid='plane-survey'>
        <p className='m-0 text-13px leading-21px text-t-primary'>{t('settings.plane.survey.intro')}</p>
        <p className='m-0 text-12px leading-20px text-t-tertiary'>{t('settings.plane.survey.privacy')}</p>
        <div className='flex flex-col gap-6px'>
          <span className='text-13px text-t-primary'>{t('settings.plane.survey.samplesLabel')}</span>
          <Input.TextArea
            aria-label={t('settings.plane.survey.samplesLabel')}
            placeholder={'https://plane.example.com/team/browse/METER-12/\nMETER-15'}
            autoSize={{ minRows: 3, maxRows: 6 }}
            value={samples}
            disabled={collecting}
            onChange={setSamples}
          />
          <span className='text-12px text-t-tertiary'>
            {t('settings.plane.survey.samplesHint', { count: sampleCount, max: SAMPLES_MAX })}
          </span>
        </div>

        {collecting && (
          <div role='status' className='flex items-center gap-8px text-13px text-t-secondary'>
            <Spin size={14} />
            {t('settings.plane.survey.collecting')}
          </div>
        )}
        {errorKey && <Alert type='error' content={t(errorKey)} />}

        {survey && !collecting && (
          <>
            <Alert
              type='success'
              content={t('settings.plane.survey.summary', {
                projects: survey.projects.filter((project) => !project.not_member).length,
                items: survey.field_items,
                task: survey.template.task.lines.length,
                defect: survey.template.defect.lines.length,
              })}
            />
            {survey.sample_errors.length > 0 && (
              <Alert
                type='warning'
                content={survey.sample_errors
                  .map((failure) =>
                    t('settings.plane.survey.sampleError', {
                      line: failure.given,
                      reason: t(`todo.plane.errors.${failure.error}`),
                    })
                  )
                  .join('\n')}
                className='whitespace-pre-line'
              />
            )}
            {survey.projects.length > 0 && (
              <div className='flex flex-col gap-4px'>
                <span className='text-13px text-t-primary'>{t('settings.plane.survey.legend')}</span>
                <span className='text-12px leading-20px text-t-secondary' data-testid='plane-survey-legend'>
                  {survey.projects.map((project) => `${project.alias} = ${project.name}`).join('　')}
                </span>
              </div>
            )}
            <div className='flex flex-col gap-6px'>
              <span className='text-13px text-t-primary'>{t('settings.plane.survey.preview')}</span>
              <pre
                data-testid='plane-survey-report'
                className='m-0 max-h-320px overflow-auto p-12px rd-8px bg-fill-2 text-12px leading-18px text-t-primary whitespace-pre-wrap break-all font-mono'
              >
                {report}
              </pre>
            </div>
            {savedPath && (
              <Alert
                type='success'
                content={t('settings.plane.survey.saved', { path: savedPath })}
                action={
                  <Button size='mini' onClick={() => void shell.showItemInFolder.invoke(savedPath).catch(() => {})}>
                    {t('settings.plane.survey.showInFolder')}
                  </Button>
                }
              />
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
