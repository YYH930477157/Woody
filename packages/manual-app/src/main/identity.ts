/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Says who the program is, before anything asks for its folders: this module is imported first.
 * `MANUAL_APP_DATA_DIR` moves its data, for tests.
 */

import path from 'node:path';
import { app } from 'electron';
import { APP_ID, APP_NAME } from '../shared/identity';

app.setName(APP_NAME);
const testDir = process.env.MANUAL_APP_DATA_DIR;
app.setPath('userData', testDir || path.join(app.getPath('appData'), APP_NAME));
// Manuals are proposed to go there.
if (testDir) app.setPath('documents', path.join(testDir, 'documents'));
app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'));
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);
