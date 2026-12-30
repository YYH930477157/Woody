/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Button, Message, Modal, Popconfirm, Spin } from '@arco-design/web-react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import useSWR from 'swr';
import { ipcBridge } from '@/common';
import type { ManualOverview } from '@/common/types/todo/manualRun';
import { Row } from './fields';
import { manualError, MANUAL_K } from './useManualRun';

const K = `${MANUAL_K}.overview`;
const EXTENSIONS = ['md', 'markdown', 'txt'];

/** The names of files stand out from what is said about them. */
const Words = ({ text }: { text: string }) => (
  <>
    {text.split(/(`[^`]+`)/).map((part, index) =>
      index % 2 ? (
        // oxlint-disable-next-line react/no-array-index-key -- the parts of one line never move
        <code key={index} className='font-mono text-12px font-600 text-t-primary'>
          {part.slice(1, -1)}
        </code>
      ) : (
        part
      )
    )}
  </>
);

/** Headings, points and plain lines are all that such a document has; anything else is shown as it is written. */
const Line = ({ text }: { text: string }) => {
  const [, marks, title] = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(text) ?? [];
  if (marks)
    return (
      <div
        className={`font-600 text-t-primary ${marks.length === 1 ? 'text-16px mb-6px' : 'text-14px mt-14px mb-4px'}`}
      >
        <Words text={title} />
      </div>
    );
  const [, point] = /^\s*[-*]\s+(.*)$/.exec(text) ?? [];
  if (point)
    return (
      <div className='flex gap-8px'>
        <span aria-hidden='true'>·</span>
        <span className='min-w-0 break-words'>
          <Words text={point} />
        </span>
      </div>
    );
  const [, quote] = /^\s*>\s?(.*)$/.exec(text) ?? [];
  return (
    <div className={`break-words whitespace-pre-wrap ${quote === undefined ? '' : 'text-12px text-t-tertiary'}`}>
      <Words text={quote ?? text} />
    </div>
  );
};

const CELLS = /^\s*\|(.*)\|\s*$/;
const RULE = /^\s*\|[\s:|-]+\|\s*$/;

/** The document with its tables; a line is known by its number. */
const Text = ({ text }: { text: string }) => {
  const blocks: { at: number; line: string; rows: string[][] }[] = [];
  text.split(/\r?\n/).forEach((line, at) => {
    const cells = CELLS.exec(line)?.[1].split('|');
    const last = blocks.at(-1);
    if (!cells) blocks.push({ at, line, rows: [] });
    else if (last && last.rows.length > 0) {
      if (!RULE.test(line)) last.rows.push(cells);
    } else blocks.push({ at, line, rows: [cells] });
  });
  return blocks.map(({ at, line, rows }) =>
    rows.length > 0 ? (
      <table key={at} className='my-6px border-collapse'>
        <tbody>
          {rows.map((cells, row) => (
            // oxlint-disable-next-line react/no-array-index-key -- the rows of a text never move
            <tr key={row}>
              {cells.map((cell, column) => (
                <td
                  // oxlint-disable-next-line react/no-array-index-key -- as above
                  key={column}
                  className={`px-10px py-4px align-top border border-solid border-[var(--border-base)] ${row === 0 ? 'font-600 text-t-primary' : ''}`}
                >
                  <Words text={cell.trim()} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    ) : line.trim() ? (
      <Line key={at} text={line} />
    ) : (
      <div key={at} className='h-6px' />
    )
  );
};

/** The document on what every file of the code is for, to be read. */
export function OverviewReader({
  team_id,
  overview,
  onClose,
}: {
  team_id: string;
  overview: ManualOverview;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { data, error } = useSWR(
    ['manual-run.overview-text', team_id, overview.updated_at],
    () => ipcBridge.manualRun.overviewText.invoke({ team_id }),
    { revalidateOnFocus: false }
  );
  const show = (): void => {
    ipcBridge.shell.showItemInFolder.invoke(overview.file).catch((): void => {
      Message.error(t('team.workbench.docs.openFailed'));
    });
  };
  return (
    <Modal
      visible
      title={t(`${K}.title`)}
      style={{ width: 760, maxWidth: 'calc(100vw - 32px)' }}
      onCancel={onClose}
      footer={
        <div className='flex items-center gap-12px text-start'>
          <span className='flex-1 min-w-0 text-12px leading-18px text-t-tertiary'>{t(`${K}.hint`)}</span>
          <Button className='shrink-0' data-testid='manual-overview-folder' onClick={show}>
            {t(`${K}.folder`)}
          </Button>
        </div>
      }
    >
      <div
        className='max-h-[calc(100vh-260px)] overflow-y-auto text-13px leading-22px text-t-secondary'
        data-testid='manual-overview-text'
      >
        {error ? manualError(t, error) : data ? <Text text={data.text} /> : <Spin />}
      </div>
    </Modal>
  );
}

/** What is known about the files of the code, with the way to bring along a document that says it. */
export default function OverviewRow({ team_id }: { team_id: string }) {
  const { t } = useTranslation();
  const { data: overview, mutate } = useSWR(
    ['manual-run.overview', team_id],
    () => ipcBridge.manualRun.overview.invoke({ team_id }),
    // The document changes outside of this window too, so every opening asks again.
    { dedupingInterval: 0 }
  );
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  if (overview === undefined) return null;

  const set = async (file: string | null) => {
    setBusy(true);
    try {
      await ipcBridge.manualRun.setOverview.invoke({ team_id, file });
      if (file) Message.success(t(`${K}.done`));
    } catch (error) {
      console.error('[Workbench] the document on the software could not be changed:', error);
      Message.error(manualError(t, error));
    } finally {
      setBusy(false);
      void mutate();
    }
  };
  const choose = async () => {
    const [file] =
      (await ipcBridge.dialog.showOpen.invoke({
        properties: ['openFile'],
        filters: [{ name: t(`${K}.fileType`), extensions: EXTENSIONS }],
      })) ?? [];
    if (file) await set(file);
  };
  const { source, name = '', described = 0, total = 0, updated_at = 0 } = overview ?? {};
  const says = !source
    ? 'none'
    : source === 'generated' && described < total
      ? 'partly'
      : source === 'imported' && described === 0
        ? 'importedPlain'
        : source;
  const isOwn = source === 'imported' || source === 'edited';
  return (
    <Row label={t(`${K}.title`)}>
      <div
        className='text-12px leading-18px text-t-secondary'
        data-testid='manual-overview'
        data-source={source ?? 'none'}
      >
        {t(`${K}.${says}`, { name, described, total, date: dayjs(updated_at).format('YYYY-MM-DD') })}
      </div>
      <div className='flex items-center gap-8px flex-wrap'>
        {overview && (
          <Button size='mini' data-testid='manual-overview-open' onClick={() => setOpen(true)}>
            {t(`${K}.open`)}
          </Button>
        )}
        <Button size='mini' loading={busy} data-testid='manual-overview-import' onClick={() => void choose()}>
          {t(`${K}.${source === 'imported' ? 'importOther' : 'import'}`)}
        </Button>
        {overview && (
          <Popconfirm title={t(`${K}.againConfirm`)} onOk={() => set(null)}>
            <Button size='mini' type='text' disabled={busy} data-testid='manual-overview-again'>
              {t(`${K}.${isOwn ? 'againOwn' : 'again'}`)}
            </Button>
          </Popconfirm>
        )}
      </div>
      {open && overview && <OverviewReader team_id={team_id} overview={overview} onClose={() => setOpen(false)} />}
    </Row>
  );
}
