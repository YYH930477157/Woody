/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import { ipcBridge } from '@/common';
import { Spin } from '@arco-design/web-react';
import React from 'react';
import { useParams } from 'react-router-dom';
import useSWR from 'swr';
import WorkbenchPage from './WorkbenchPage';

/** The /team/:id route: a team is shown as its project's workbench. */
const WorkbenchIndex: React.FC = () => {
  const { id } = useParams<{ id: string }>();

  const { data: team, isLoading } = useSWR(id ? `team/${id}` : null, () => ipcBridge.team.get.invoke({ id: id! }));

  if (isLoading) return <Spin loading />;
  if (!team) return null;
  return <WorkbenchPage key={team.id} team={team} />;
};

export default WorkbenchIndex;
