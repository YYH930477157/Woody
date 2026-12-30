/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ModuleGuide } from '@/common/types/todo/docStandards';

/** Asked last of every chapter when no requirement list names what else there is. */
export const EN_BEYOND = `For each function the lines above do not ask about, and that a user sees, operates or sets:
- what it is for and when it takes effect
- how to operate or set it, with its default and range`;

/** The same as the Chinese ones, line by line. */
export const EN: readonly ModuleGuide[] = [
  {
    id: 'display',
    name: 'Display',
    words: ['display', 'LCD', 'keys'],
    text: `For each display mode (such as automatic scrolling, reading by key, display without power):
- How to enter and leave it, and after how long without a key press it ends by itself
- Which objects it shows, in which order, with their codes (table)
- The format of each object: digits before and after the decimal point, unit (table)
- How long each screen stays, and whether that can be set
For each key:
- What a short and a long press do
What the icons and signs on the screen mean (table)
When the backlight comes on and how long it stays on
Whether and how the display can be read during a power failure
Which indicator lights there are and what they mean
Which error codes and messages the screen shows and what they mean (table)`,
  },
  {
    id: 'metering',
    name: 'Metering',
    words: ['metering', 'energy measurement', 'measurement'],
    text: `Which energies are measured: active and reactive, import and export, total and per phase, per tariff or not (table)
How the total is made from import and export and from the phases
Which instantaneous values there are, with unit and decimals (table)
Pulse output and pulse light: the constant, and the energy they stand for
How the energy registers are kept during a power failure
What happens when a register reaches its highest value`,
  },
  {
    id: 'demand',
    name: 'Demand',
    words: ['demand'],
    text: `How demand is calculated: block or sliding window
Demand period and sliding interval: default and range
Which maximum demands are recorded, per tariff or not, with their time or not (table)
When the maximum demand is reset, and when it starts again after that
What happens to the period in progress when the clock is set or the power fails`,
  },
  {
    id: 'tariff',
    name: 'Tariffs',
    words: ['tariff', 'time of use'],
    text: `How many tariffs there are at most
How many switching times a day can have, and how exact they are
How many day tables, week tables and seasons can be set, and how they work together
How many special days (holidays) there are, and whether they come before the week table
How the passive tables are written and when they take over
Which tariff counts when no table is set or the clock is wrong
How to see the tariff that counts now`,
  },
  {
    id: 'billing',
    name: 'Billing and snapshots',
    words: ['billing', 'snapshot'],
    text: `For each kind of billing or snapshot (such as monthly billing, daily snapshot, billing by hand):
- When it happens, the default time and the range
- Which data are saved (table)
- How many are kept at most, and what happens when the memory is full
Which values are reset at billing, and which go on
How to close a period by hand, how much time must lie between two, and what the display shows when it is refused
Whether a billing time missed during a power failure is made up for afterwards
What happens when the clock is set past a billing time
How to look up earlier billing data`,
  },
  {
    id: 'profile',
    name: 'Load profile',
    words: ['load profile', 'profile', 'load curve'],
    text: `For each load profile:
- What it is for
- Capture objects: how many there are, what they are and their units (table)
- Capture period: the default and the values it can be set to
- Capacity: how many entries at most, and how many days that is with the default period
- What happens when it is full
- Whether the entries stay when the capture period or the capture objects are changed
- What the status marks of an entry mean (table)
What happens when the clock is set forward or back: whether missing entries are filled in, and what becomes of a time that comes twice
What happens to the entries during a power failure: whether they are filled in, with which values, and how that is marked
What happens when daylight saving time begins and ends
How to read the profile, and whether a part of it can be read by time`,
  },
  {
    id: 'event',
    name: 'Events',
    words: ['event'],
    text: `Which event logs there are, how many entries each keeps, and what happens when one is full (table)
What an entry holds, such as time, code and the values at that moment
For each event with a limit (such as over-voltage, under-voltage, over-current, voltage failure, too much power):
- When it is recorded: limit and delay, default and range
- When it ends
Which events are recorded during a power failure
What the event codes mean (table)
How to look up events, whether they can be cleared, and by whom`,
  },
  {
    id: 'alarm',
    name: 'Alarms',
    words: ['alarm'],
    text: `Which alarms there are and what causes them (table)
What the display, the lights and the communication do during an alarm
How an alarm ends: by itself or by hand, and with which steps
Which alarms can be masked or set, and the default
Whether alarms are reported by themselves, and what happens when that fails`,
  },
  {
    id: 'tamper',
    name: 'Tamper detection',
    words: ['tamper', 'fraud', 'theft'],
    text: `For each kind of tampering that is detected (such as an open cover, an open terminal cover, a magnet, reversed current, a missing neutral):
- How it is recognized: limit and delay
- What happens then: record, message, disconnection
What is still detected during a power failure
What happens when the cause is gone, and who can clear the record`,
  },
  {
    id: 'relay',
    name: 'Load control',
    words: ['load control', 'load switch', 'relay', 'disconnect'],
    text: `For each reason to switch the load off (such as too much power, a remote command, an action at the meter, no credit):
- When it switches off: limit and delay, default and range
- How it is switched on again: by itself, by key or remotely, and after how long
- What the display shows while it is off
How to switch the load on by key, step by step
Whether it locks after several disconnections, and how that is undone
Which control modes there are and which is the default
What state the switch has after a power failure`,
  },
  {
    id: 'communication',
    name: 'Communication',
    words: ['communication'],
    text: `For each communication port:
- What it is for and how to connect it
- Default settings and range: baud rate, data bits, parity, stop bits, address (table)
- Which protocol it uses
- How to see that it works
Which access levels there are, and what each can read and set (no passwords or keys)
What happens after several wrong passwords or failed authentications`,
  },
  {
    id: 'clock',
    name: 'Clock',
    words: ['clock', 'time setting', 'daylight saving'],
    text: `How the clock can be set, and by how much at most each time
What setting the clock does to tariffs, billing, load profile and events
Daylight saving time: on or off by default, when it changes, and how to set it
How to set the time zone
What keeps the clock running during a power failure, and for how long
What is shown when the clock battery is low or the clock is wrong, and what to do then`,
  },
  {
    id: 'quality',
    name: 'Power quality',
    words: ['power quality', 'voltage quality', 'harmonic'],
    text: `For each thing that is monitored (such as voltage deviation, sags, swells, interruptions, harmonics):
- How it is recognized: limit and delay, default and range
- What is recorded, and how many entries are kept
How long the statistics period is and which values are formed
How to look up the results`,
  },
  {
    id: 'prepayment',
    name: 'Prepayment',
    words: ['prepayment', 'top-up', 'credit'],
    text: `How to top up, step by step, with what is shown when it works and when it does not
How low credit is announced, and at which limit
What happens when the credit is used up, and whether there is emergency credit
At which times the supply is not cut off
How to see the credit and earlier top-ups
What the codes for a refused top-up mean (table)`,
  },
  {
    id: 'upgrade',
    name: 'Firmware upgrade',
    words: ['upgrade', 'firmware'],
    text: `What can be upgraded, and through which port
Whether metering and display are interrupted
What happens when an upgrade fails or the power fails during it
Which data and settings are kept
How to see the present version`,
  },
  {
    id: 'specification',
    name: 'Technical data',
    words: ['technical data', 'specification', 'technical parameters'],
    text: `Electrical data: rated voltage and working range, currents, frequency, accuracy class, own consumption (table)
Pulse constant
Temperature and humidity range for operation, limits and storage
The highest number of tariffs and switching times, and how much billing, load profile and events can hold (table)
How long data and clock are kept without power
Degree of protection, size and weight`,
  },
];
