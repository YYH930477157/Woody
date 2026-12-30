/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import '@/common/adapter/browser';
import React from 'react';
import { createRoot } from 'react-dom/client';
import '@arco-design/web-react/es/_util/react-19-adapter';
import '@arco-design/web-react/dist/css/arco.css';
import 'uno.css';
import '@renderer/styles/arco-override.css';
import '@renderer/styles/themes/index.css';
import './styles/tokens.css';
import './styles/arco.css';
import { appCalls } from '../shared/calls';
import App from './App';
import { followTheme } from './hooks/useAppearance';
import { startTexts } from './texts';

const root = createRoot(document.getElementById('root')!);

followTheme();
appCalls.settings
  .invoke()
  .then(async (settings) => {
    await startTexts(settings.language);
    root.render(<App first={settings} />);
  })
  .catch((error: unknown) => console.error('[ManualApp] the page could not start:', error));
