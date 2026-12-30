/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button } from '@arco-design/web-react';
import styles from './Chips.module.css';

export type Chip = { value: string; label: string; isOn: boolean };

/** Choices to switch on and off. */
export default function Chips({
  chips,
  label,
  onPress,
}: {
  chips: Chip[];
  label: string;
  onPress: (value: string) => void;
}) {
  return (
    <div className={styles.chips} role='group' aria-label={label}>
      {chips.map(({ value, label: text, isOn }) => (
        <Button key={value} className={styles.chip} aria-pressed={isOn} onClick={() => onPress(value)}>
          {text}
        </Button>
      ))}
    </div>
  );
}
