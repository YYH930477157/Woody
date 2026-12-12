/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo } from 'react';
import { Empty } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { InspectionGraphEdge, InspectionGraphNode } from '@/common/types/codebaseMemory/types';

type PositionedNode = InspectionGraphNode & { x: number; y: number };

const NODE_W = 152;
const NODE_H = 58;
const GAP_X = 24;
const ROW_H = 128;

type ModuleGraphSvgProps = {
  nodes: InspectionGraphNode[];
  edges: InspectionGraphEdge[];
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  onSelectNode: (id: string) => void;
  onSelectEdge: (id: string) => void;
};

/**
 * Clean 3-tier layered module-level dependency graph (experts -> unowned -> shared).
 * Keeps the visual surface at 5-16 module cards rather than a hairball of thousands of AST nodes.
 */
export const ModuleGraphSvg: React.FC<ModuleGraphSvgProps> = ({
  nodes,
  edges,
  selectedNodeId,
  selectedEdgeId,
  onSelectNode,
  onSelectEdge,
}) => {
  const { t } = useTranslation();

  const layout = useMemo(() => {
    const experts = nodes.filter((n) => n.kind === 'expert');
    const unowned = nodes.filter((n) => n.kind === 'unowned');
    const shared = nodes.filter((n) => n.kind === 'shared');

    const tiers: Array<{ label: string; items: InspectionGraphNode[] }> = [];
    // Split experts into 2 balanced rows if there are more than 4
    if (experts.length > 4) {
      const half = Math.ceil(experts.length / 2);
      tiers.push({
        label: t('conversation.codebaseMemory.workbench.deps.tierExperts'),
        items: experts.slice(0, half),
      });
      tiers.push({ label: '', items: experts.slice(half) });
    } else if (experts.length > 0) {
      tiers.push({ label: t('conversation.codebaseMemory.workbench.deps.tierExperts'), items: experts });
    }
    if (unowned.length > 0) {
      tiers.push({ label: t('conversation.codebaseMemory.workbench.deps.tierUnowned'), items: unowned });
    }
    if (shared.length > 0) {
      tiers.push({ label: t('conversation.codebaseMemory.workbench.deps.tierShared'), items: shared });
    }

    const maxCols = Math.max(1, ...tiers.map((tier) => tier.items.length));
    const width = Math.max(580, maxCols * (NODE_W + GAP_X) + 60);
    const height = Math.max(240, tiers.length * ROW_H + 36);

    const positioned: PositionedNode[] = [];
    const tierHeaders: Array<{ y: number; label: string }> = [];

    tiers.forEach((tier, tierIdx) => {
      const y = 34 + tierIdx * ROW_H;
      if (tier.label) tierHeaders.push({ y: y - 12, label: tier.label });
      const rowWidth = tier.items.length * NODE_W + Math.max(0, tier.items.length - 1) * GAP_X;
      const startX = Math.max(20, (width - rowWidth) / 2);
      tier.items.forEach((item, colIdx) => {
        positioned.push({
          ...item,
          x: startX + colIdx * (NODE_W + GAP_X),
          y,
        });
      });
    });

    const nodeMap = new Map(positioned.map((n) => [n.id, n] as const));
    return { width, height, positioned, nodeMap, tierHeaders };
  }, [nodes, t]);

  if (nodes.length === 0) {
    return <Empty description={t('conversation.codebaseMemory.workbench.deps.emptyGraph')} />;
  }

  return (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      style={{ width: '100%', maxWidth: `${layout.width}px`, height: 'auto' }}
      data-testid='arch-module-graph-svg'
    >
      <defs>
        <marker
          id='arch-arrow-call'
          viewBox='0 0 10 10'
          refX='9'
          refY='5'
          markerWidth='6'
          markerHeight='6'
          orient='auto-start-reverse'
        >
          <path d='M 0 1 L 10 5 L 0 9 z' fill='var(--primary)' />
        </marker>
        <marker
          id='arch-arrow-global'
          viewBox='0 0 10 10'
          refX='9'
          refY='5'
          markerWidth='6'
          markerHeight='6'
          orient='auto-start-reverse'
        >
          <path d='M 0 1 L 10 5 L 0 9 z' fill='var(--warning)' />
        </marker>
      </defs>

      {layout.tierHeaders.map((header) => (
        <text key={`${header.y}-${header.label}`} x={14} y={header.y} fontSize={11} fill='var(--bg-6)'>
          {header.label}
        </text>
      ))}

      {edges.map((edge, idx) => {
        const from = layout.nodeMap.get(edge.from);
        const to = layout.nodeMap.get(edge.to);
        if (!from || !to) return null;
        const x1 = from.x + NODE_W / 2;
        const y1 = from.y + NODE_H / 2;
        const x2 = to.x + NODE_W / 2;
        const y2 = to.y + NODE_H / 2;
        const sameRow = Math.abs(y1 - y2) < 10;
        const bend = sameRow ? -34 : ((idx % 3) - 1) * 18;
        const mx = (x1 + x2) / 2 + (sameRow ? 0 : bend);
        const my = (y1 + y2) / 2 + (sameRow ? bend : 0);
        const isSelected = selectedEdgeId === edge.id;
        const isRelated = !selectedNodeId || edge.from === selectedNodeId || edge.to === selectedNodeId;
        const stroke = edge.kind === 'global' ? 'var(--warning)' : 'var(--primary)';
        const opacity = isSelected ? 1 : isRelated ? 0.85 : 0.25;
        const badgeText =
          edge.kind === 'global'
            ? t('conversation.codebaseMemory.workbench.deps.edgeGlobal', { count: edge.count })
            : t('conversation.codebaseMemory.workbench.deps.edgeCalls', { count: edge.count });

        return (
          <g key={edge.id} style={{ cursor: 'pointer' }} onClick={() => onSelectEdge(edge.id)}>
            <path
              d={`M ${x1} ${y1} Q ${mx} ${my} ${x2} ${y2}`}
              fill='none'
              stroke={stroke}
              strokeWidth={isSelected ? 2.8 : 1.8}
              strokeDasharray={edge.kind === 'global' ? '6 4' : undefined}
              opacity={opacity}
              markerEnd={`url(#arch-arrow-${edge.kind})`}
            />
            <rect
              x={mx - 38}
              y={my - 9}
              width={76}
              height={18}
              rx={9}
              fill={isSelected ? stroke : 'var(--bg-base)'}
              stroke={stroke}
              strokeWidth={1}
              opacity={isSelected ? 1 : isRelated ? 0.95 : 0.45}
            />
            <text
              x={mx}
              y={my + 3.5}
              textAnchor='middle'
              fontSize={10}
              fontWeight={600}
              fill={isSelected ? 'var(--text-white)' : 'var(--text-primary)'}
            >
              {badgeText}
            </text>
          </g>
        );
      })}

      {layout.positioned.map((node) => {
        const selected = selectedNodeId === node.id;
        const accent =
          node.kind === 'expert' ? 'var(--primary)' : node.kind === 'shared' ? 'var(--info)' : 'var(--bg-5)';
        const label = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label;
        const sub = t('conversation.codebaseMemory.workbench.deps.nodeStats', {
          files: node.filesCount,
          funcs: node.functionsCount,
        });
        return (
          <g
            key={node.id}
            style={{ cursor: 'pointer' }}
            data-testid={`arch-graph-node-${node.id}`}
            onClick={() => onSelectNode(node.id)}
          >
            <rect
              x={node.x}
              y={node.y}
              width={NODE_W}
              height={NODE_H}
              rx={10}
              fill={selected ? 'color-mix(in srgb, var(--primary) 12%, var(--bg-base))' : 'var(--bg-base)'}
              stroke={selected ? 'var(--primary)' : 'var(--border-base)'}
              strokeWidth={selected ? 2.2 : 1.2}
            />
            <rect x={node.x} y={node.y} width={5} height={NODE_H} rx={3} fill={accent} />
            <text x={node.x + 14} y={node.y + 24} fontSize={12} fontWeight={700} fill='var(--text-primary)'>
              {label}
            </text>
            <text x={node.x + 14} y={node.y + 42} fontSize={10.5} fill='var(--bg-6)'>
              {sub}
            </text>
          </g>
        );
      })}
    </svg>
  );
};
