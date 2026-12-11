/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import type { IconSvgProps } from './createIcon';

/**
 * Local 24x24 Lucide-style SVGs for icons without a direct match in lucide-react v1.x
 * (dropped brand marks and domain-specific shapes).
 */

/** GitHub Octocat outline mark (Lucide v1.x removed brand icons). */
export const GithubSvg: React.FC<IconSvgProps> = ({
  size = 24,
  color = 'currentColor',
  fill = 'none',
  strokeWidth = 2,
  ...rest
}) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 24 24'
    fill={fill}
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap='round'
    strokeLinejoin='round'
    {...rest}
  >
    <path d='M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4' />
    <path d='M9 18c-4.51 2-5-2-7-2' />
  </svg>
);

/** Forging hammer resting above an anvil. */
export const HammerAndAnvilSvg: React.FC<IconSvgProps> = ({
  size = 24,
  color = 'currentColor',
  fill = 'none',
  strokeWidth = 2,
  ...rest
}) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 24 24'
    fill={fill}
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap='round'
    strokeLinejoin='round'
    {...rest}
  >
    <path d='M4 6a3 3 0 0 1 3-3h1v7H5a1 1 0 0 1-1-1z' />
    <path d='M8 5h12a1 1 0 0 1 1 1v1a1 1 0 0 1-1 1H8' />
    <path d='M3 14h18c0 2.5-1.5 4-4.5 4h-2l1.5 3H7l1.5-3H6a3 3 0 0 1-3-3z' />
  </svg>
);

/** Magician's top hat with oval opening and curved brim. */
export const MagicHatSvg: React.FC<IconSvgProps> = ({
  size = 24,
  color = 'currentColor',
  fill = 'none',
  strokeWidth = 2,
  ...rest
}) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 24 24'
    fill={fill}
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap='round'
    strokeLinejoin='round'
    {...rest}
  >
    <ellipse cx='12' cy='6' rx='6' ry='2.5' />
    <path d='M6 6L6.8 14C4.5 14.7 3 16 3 17.5C3 19.6 7 21 12 21C17 21 21 19.6 21 17.5C21 16 19.5 14.7 17.2 14L18 6' />
    <path d='M6.8 14C8.2 15.2 10 15.8 12 15.8C14 15.8 15.8 15.2 17.2 14' />
  </svg>
);

/** Checkerboard mosaic tile grid (used for matrix / heatmap views). */
export const MosaicSvg: React.FC<IconSvgProps> = ({
  size = 24,
  color = 'currentColor',
  fill = 'none',
  strokeWidth = 2,
  ...rest
}) => (
  <svg
    width={size}
    height={size}
    viewBox='0 0 24 24'
    fill={fill}
    stroke={color}
    strokeWidth={strokeWidth}
    strokeLinecap='round'
    strokeLinejoin='round'
    {...rest}
  >
    <rect x='3' y='3' width='5' height='5' rx='1' />
    <rect x='16' y='3' width='5' height='5' rx='1' />
    <rect x='9.5' y='9.5' width='5' height='5' rx='1' />
    <rect x='3' y='16' width='5' height='5' rx='1' />
    <rect x='16' y='16' width='5' height='5' rx='1' />
  </svg>
);
