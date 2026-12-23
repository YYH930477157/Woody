/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useMemo, useState } from 'react';
import { Button, Tag } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import type { CodebaseMemoryInspection } from '@/common/types/codebaseMemory/types';
import type { ModuleExpertsFile } from '@/common/types/team/moduleExperts';
import { ExpertOwnershipPane } from './ExpertOwnershipPane';
import { ModuleGraphSvg } from './ModuleGraphSvg';
import styles from './DependencyView.module.css';

type DependencyViewProps = {
  inspection: CodebaseMemoryInspection;
  busy: boolean;
  onSaveExperts: (next: ModuleExpertsFile) => Promise<boolean>;
  onRepairExperts: () => Promise<boolean>;
  onResetExperts: () => Promise<boolean>;
  onOpenExpertsFile: () => Promise<boolean>;
  onInspectSymbol: (symbol: string) => void;
};

export const DependencyView: React.FC<DependencyViewProps> = ({
  inspection,
  busy,
  onSaveExperts,
  onRepairExperts,
  onResetExperts,
  onOpenExpertsFile,
  onInspectSymbol,
}) => {
  const { t } = useTranslation();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => inspection.graph.nodes[0]?.id ?? null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(() => inspection.graph.edges[0]?.id ?? null);

  const nodeLabelMap = useMemo(
    () => new Map(inspection.graph.nodes.map((node) => [node.id, node.label] as const)),
    [inspection.graph.nodes]
  );

  const selectedEdge = useMemo(
    () => inspection.graph.edges.find((edge) => edge.id === selectedEdgeId) ?? inspection.graph.edges[0] ?? null,
    [inspection.graph.edges, selectedEdgeId]
  );

  const handleSelectNode = (nodeId: string) => {
    setSelectedNodeId((prev) => (prev === nodeId ? null : nodeId));
    const related = inspection.graph.edges.find((edge) => edge.from === nodeId || edge.to === nodeId);
    if (related) setSelectedEdgeId(related.id);
  };

  return (
    <div className={styles.root} data-testid='arch-deps-view'>
      <div className={styles.graphStage}>
        <div className={styles.graphLegend}>
          <div className='flex items-center gap-12px flex-wrap'>
            <span className='font-600 text-t-primary'>
              {t('conversation.codebaseMemory.workbench.deps.graphTitle', { count: inspection.graph.nodes.length })}
            </span>
            <span>
              <span className={styles.legendCall} />
              {t('conversation.codebaseMemory.workbench.deps.legendCall')}
            </span>
            <span>
              <span className={styles.legendGlobal} />
              {t('conversation.codebaseMemory.workbench.deps.legendGlobal')}
            </span>
          </div>
          <span className='text-11px text-t-tertiary'>{t('conversation.codebaseMemory.workbench.deps.clickHint')}</span>
        </div>

        <div className={styles.svgWrap}>
          <ModuleGraphSvg
            nodes={inspection.graph.nodes}
            edges={inspection.graph.edges}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdge?.id ?? null}
            onSelectNode={handleSelectNode}
            onSelectEdge={setSelectedEdgeId}
          />
        </div>

        <div className={styles.edgeBar} data-testid='arch-edge-detail'>
          {inspection.graph.callsError && (
            <div className='text-12px text-warning mb-4px' data-testid='arch-calls-error'>
              {t('conversation.codebaseMemory.workbench.deps.callsUnavailable', {
                reason: inspection.graph.callsError,
              })}
            </div>
          )}
          {selectedEdge ? (
            <>
              <div className='flex items-center justify-between gap-8px mb-4px'>
                <div className='flex items-center gap-6px flex-wrap text-12px'>
                  <span className='font-600 text-t-primary'>
                    {nodeLabelMap.get(selectedEdge.from) ?? selectedEdge.from} →{' '}
                    {nodeLabelMap.get(selectedEdge.to) ?? selectedEdge.to}
                  </span>
                  <Tag size='small' color={selectedEdge.kind === 'global' ? 'orange' : 'arcoblue'}>
                    {selectedEdge.kind === 'global'
                      ? t('conversation.codebaseMemory.workbench.deps.edgeGlobal', { count: selectedEdge.count })
                      : t('conversation.codebaseMemory.workbench.deps.edgeCalls', { count: selectedEdge.count })}
                  </Tag>
                </div>
                {selectedEdge.samples[0] && (
                  <Button
                    size='mini'
                    type='text'
                    onClick={() => {
                      const firstToken = selectedEdge.samples[0].split(/\s+/)[0] ?? '';
                      if (firstToken) onInspectSymbol(firstToken);
                    }}
                  >
                    {t('conversation.codebaseMemory.workbench.health.checkCalls')}
                  </Button>
                )}
              </div>
              {selectedEdge.samples.map((sample) => (
                <div key={sample} className='font-mono text-11.5px text-t-secondary py-1px'>
                  • {sample}
                </div>
              ))}
            </>
          ) : inspection.graph.callsError ? null : (
            <div className='text-12px text-t-tertiary'>
              {t('conversation.codebaseMemory.workbench.deps.noCrossModuleEdges')}
            </div>
          )}
        </div>
      </div>

      <ExpertOwnershipPane
        inspection={inspection}
        selectedNodeId={selectedNodeId}
        busy={busy}
        onSaveExperts={onSaveExperts}
        onRepairExperts={onRepairExperts}
        onResetExperts={onResetExperts}
        onOpenExpertsFile={onOpenExpertsFile}
      />
    </div>
  );
};
