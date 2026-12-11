/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { LucideProps } from 'lucide-react';
import React from 'react';

type IconTheme = 'outline' | 'filled' | 'two-tone' | 'multi-color';
type StrokeLinecap = 'butt' | 'round' | 'square';
type StrokeLinejoin = 'miter' | 'round' | 'bevel';

type IconOwnProps = {
  size?: number | string;
  fill?: string | string[];
  strokeWidth?: number;
  theme?: IconTheme;
  spin?: boolean;
  strokeLinecap?: StrokeLinecap;
  strokeLinejoin?: StrokeLinejoin;
  rtl?: boolean;
};

/**
 * Props accepted by every icon exported from `@renderer/components/icons`.
 * Preserves the legacy icon-park prop surface while delegating rendering to Lucide icons.
 */
export type IconProps = IconOwnProps & Omit<React.HTMLAttributes<HTMLSpanElement>, keyof IconOwnProps>;

/**
 * Minimal SVG prop contract shared by Lucide icons and local 24x24 Lucide-style SVGs.
 */
export type IconSvgProps = Pick<LucideProps, 'size' | 'color' | 'fill' | 'strokeWidth' | 'aria-hidden' | 'focusable'>;

type IconSource = React.ComponentType<IconSvgProps>;

type CreateIconOptions = {
  /** Allow `theme='filled'` to fill the SVG shape (only for closed silhouettes without inner strokes). */
  fillable?: boolean;
};

const DEFAULT_ICON_PARK_STROKE_WIDTH = 4;

/** Convert PascalCase icon names (e.g. `AddUser`) to kebab-case (`add-user`) for `.i-icon-*` classes. */
function toKebabCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Resolve icon-park's `fill` prop (string or color tuple) to a single stroke/fill color. */
function resolveColor(fill: string | string[] | undefined): string {
  if (Array.isArray(fill)) {
    const first = fill[0];
    return typeof first === 'string' && first.length > 0 ? first : 'currentColor';
  }
  return typeof fill === 'string' && fill.length > 0 ? fill : 'currentColor';
}

/**
 * Wrap a Lucide (or Lucide-style 24x24) SVG icon in an icon-park-compatible component.
 *
 * Maps `size` to SVG width/height, `fill` (first entry if array) to SVG stroke color,
 * and `strokeWidth` from icon-park's 48-unit scale to Lucide's 24-unit scale (`value / 2`).
 * All remaining span attributes and the forwarded ref attach to the outer `span.i-icon`.
 */
export function createIcon(
  name: string,
  Icon: IconSource,
  options?: CreateIconOptions
): React.ForwardRefExoticComponent<IconProps & React.RefAttributes<HTMLSpanElement>> {
  const kebabName = toKebabCase(name);
  const fillable = options?.fillable === true;

  const WrappedIcon = React.forwardRef<HTMLSpanElement, IconProps>(function IconComponent(
    {
      size = '1em',
      fill,
      strokeWidth,
      theme = 'outline',
      spin = false,
      strokeLinecap: _strokeLinecap,
      strokeLinejoin: _strokeLinejoin,
      rtl: _rtl,
      className,
      ...rest
    },
    ref
  ) {
    const color = resolveColor(fill);
    const lucideStrokeWidth = (strokeWidth ?? DEFAULT_ICON_PARK_STROKE_WIDTH) / 2;
    const svgFill = theme === 'filled' && fillable ? color : 'none';
    const spanClassName = ['i-icon', `i-icon-${kebabName}`, spin ? 'i-icon-spin' : '', className]
      .filter(Boolean)
      .join(' ');

    return (
      <span ref={ref} {...rest} className={spanClassName}>
        <Icon
          size={size}
          color={color}
          fill={svgFill}
          strokeWidth={lucideStrokeWidth}
          aria-hidden='true'
          focusable='false'
        />
      </span>
    );
  });

  WrappedIcon.displayName = name;
  return WrappedIcon;
}
