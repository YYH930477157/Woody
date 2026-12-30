/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { Button, type ButtonProps } from '@arco-design/web-react';
import styles from './Press.module.css';

/** A row or card to press: Arco's button for the keyboard and the pointer, looks of its own. */
export default function Press({ className = '', children, ...props }: ButtonProps) {
  return (
    <Button {...props} type='text' className={`${styles.press} ${className}`}>
      {children}
    </Button>
  );
}
