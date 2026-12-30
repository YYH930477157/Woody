/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * What the code of each built-in checklist's subject is usually called: common English words and
 * abbreviations of the trade, none of them a company's. `abc*` stands for every word that begins so.
 */
export const CODE_WORDS: Readonly<Record<string, readonly string[]>> = {
  display: ['disp*', 'lcd', 'screen*', 'segment*', 'icon*', 'backlight', 'key', 'keys', 'button*', 'scroll*', 'led'],
  metering: [
    'energy',
    'energies',
    'import*',
    'export*',
    'kwh',
    'wh',
    'kvarh',
    'varh',
    'reactive',
    'apparent',
    'pulse*',
    'volt*',
    'current',
    'amp*',
    'power',
    'factor',
    'freq*',
    'phase*',
    'instant*',
    'meas*',
  ],
  demand: ['demand*', 'md', 'sliding', 'subinterval'],
  tariff: ['tariff*', 'rate', 'rates', 'tou', 'season*', 'calendar*', 'holiday*', 'weekday*', 'special', 'switchover'],
  billing: ['bill*', 'settle*', 'freeze', 'frozen', 'snapshot*', 'month*', 'daily'],
  profile: ['profile*', 'capture*', 'curve*', 'loadprofile*', 'interval*', 'backfill*', 'entries'],
  event: ['event*', 'evt', 'log', 'logs'],
  alarm: ['alarm*', 'alert*', 'warn*'],
  tamper: ['tamper*', 'cover', 'magnet*', 'fraud*', 'theft', 'bypass', 'reverse*', 'terminal'],
  relay: ['relay*', 'disconnect*', 'reconnect*', 'trip*', 'overload*', 'limiter', 'limit*', 'breaker', 'valve'],
  communication: [
    'comm',
    'uart',
    'baud*',
    'optical',
    'infrared',
    'rs485',
    'protocol*',
    'hdlc',
    'dlms',
    'cosem',
    'modem',
    'gprs',
    'address',
    'password*',
    'timeout*',
    'port',
    'ports',
    'modbus',
    'lora',
    'plc',
  ],
  clock: ['clock*', 'rtc', 'dst', 'daylight', 'timezone', 'sync*', 'calendar', 'battery', 'datetime'],
  quality: [
    'sag',
    'sags',
    'swell*',
    'dip',
    'dips',
    'harmonic*',
    'thd',
    'unbalance',
    'overvolt*',
    'undervolt*',
    'outage*',
  ],
  prepayment: ['prepay*', 'credit*', 'token*', 'sts', 'topup', 'recharge*', 'balance', 'emergency', 'arrears'],
  upgrade: ['upgrade*', 'firmware', 'image*', 'boot*', 'ota', 'activate*', 'version*'],
  specification: ['rated', 'nominal', 'constant', 'version*', 'capacity', 'accuracy', 'battery'],
};

/**
 * Words for what a checklist asks beside its subject, such as how energy is kept without power. Their
 * code is about other things too, so they lead nowhere; it only helps to know which of them are missing.
 */
export const SIDE_WORDS: Readonly<Record<string, readonly string[]>> = {
  metering: ['eeprom', 'fram', 'nvram', 'backup', 'rollover', 'overflow', 'wrap', 'saturat'],
  profile: ['overwrit', 'capacity'],
  relay: ['retry', 'retries', 'cooldown'],
  clock: ['supercap', 'leap', 'drift'],
};
