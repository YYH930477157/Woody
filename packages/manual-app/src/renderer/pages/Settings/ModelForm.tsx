/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Button, Input, Select } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { modelCalls } from '../../../shared/calls';
import { MODEL_KINDS, type ModelInput, type ModelKind, type ModelSettings } from '../../../shared/types';
import { appError } from '../../hooks/appError';
import styles from './Settings.module.css';

const K = 'manualApp.model';
type Said = { text: string; isWrong: boolean };

/** The service that runs the model. Saving asks it something, so that a mistake shows here and not in the work. */
export default function ModelForm({
  saved,
  onSaved,
}: {
  saved: ModelSettings | null;
  onSaved: (model: ModelSettings) => void;
}) {
  const { t } = useTranslation();
  const [input, setInput] = useState<Required<ModelInput>>({
    kind: saved?.kind ?? 'openai',
    address: saved?.address ?? '',
    model: saved?.model ?? '',
    key: '',
  });
  const [offered, setOffered] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<Said | null>(null);
  const { kind, address, model, key } = input;
  const change = (part: Partial<ModelInput>): void => {
    setInput((before) => ({ ...before, ...part }));
    setSaid(null);
  };
  // Another service or key offers other models.
  useEffect(() => setOffered(null), [kind, address, key]);

  const ask = async () => {
    if (offered || asking || (!address.trim() && kind !== 'gemini')) return;
    setAsking(true);
    try {
      setOffered(await modelCalls.offered.invoke({ kind, address, ...(key ? { key } : {}) }));
    } catch (error) {
      // Many services inside a company do not list theirs; the name can be typed.
      console.warn('[ManualApp] the service lists no models:', error);
      setOffered([]);
    } finally {
      setAsking(false);
    }
  };
  const save = async () => {
    setBusy(true);
    setSaid(null);
    try {
      onSaved(await modelCalls.save.invoke({ kind, address, model, ...(key.trim() ? { key } : {}) }));
      setInput((before) => ({ ...before, key: '' }));
      const wrong = await modelCalls.test.invoke();
      setSaid(
        wrong
          ? { text: t(`${K}.failed`, { message: wrong }), isWrong: true }
          : { text: t(`${K}.works`), isWrong: false }
      );
    } catch (error) {
      console.error('[ManualApp] saving the model failed:', error);
      setSaid({ text: appError(t, error), isWrong: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-testid='model-form'>
      <div className={styles.two}>
        <label>
          {t(`${K}.kind`)}
          <Select
            value={kind}
            options={MODEL_KINDS.map((value) => ({ value, label: t(`${K}.kinds.${value}`) }))}
            data-testid='model-kind'
            onChange={(value: ModelKind) => change({ kind: value })}
          />
        </label>
        <label>
          {t(`${K}.address`)}
          <Input
            value={address}
            placeholder={t(`${K}.${kind === 'gemini' ? 'addressOptional' : 'addressPlaceholder'}`)}
            data-testid='model-address'
            onChange={(value) => change({ address: value })}
          />
        </label>
        <label>
          {t(`${K}.key`)}
          <Input.Password
            value={key}
            placeholder={t(`${K}.${saved?.hasKey ? 'keyKept' : 'keyPlaceholder'}`)}
            data-testid='model-key'
            onChange={(value) => change({ key: value })}
          />
        </label>
        <label>
          {t(`${K}.model`)}
          <Select
            showSearch
            allowCreate
            value={model || undefined}
            loading={asking}
            options={[...new Set([...(model ? [model] : []), ...(offered ?? [])])]}
            placeholder={t(`${K}.modelPlaceholder`)}
            data-testid='model-name'
            onVisibleChange={(isOpen) => isOpen && void ask()}
            onChange={(value: string) => change({ model: value ?? '' })}
          />
        </label>
      </div>
      <div className={styles.send}>
        <span className={`${styles.said} ${said?.isWrong ? styles.wrong : ''}`} data-testid='model-said'>
          {busy ? t(`${K}.testing`) : said?.text}
        </span>
        <Button type='primary' loading={busy} data-testid='model-save' onClick={() => void save()}>
          {t(`${K}.save`)}
        </Button>
      </div>
    </div>
  );
}
