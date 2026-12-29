/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import type { TemplateText } from './types';

/** The text of the built-in manual template in English. */
export const EN: TemplateText = {
  blanks: {
    product: '[Product name]',
    model: '[Model]',
    version: '[Version]',
    date: '[Date]',
    company: '[Company]',
    author: '[Author]',
  },
  title: 'User Manual',
  cover: { model: 'Model: ', version: 'Version: ', date: 'Date: ' },
  revision: { title: 'Revision history', columns: ['Version', 'Date', 'Changes', 'Author'], first: 'First release' },
  contents: { title: 'Contents', hint: 'Right-click here and choose Update Field to show the contents.' },
  labels: { table: 'Table', figure: 'Figure' },
  guide: 'Writing guide',
  fonts: { latin: 'Arial', body: '宋体', heading: '黑体', language: 'en-US' },
  body: `
# About this manual

This manual describes the functions, operation and settings of the [Product name]. It is written for the people who install, maintain and use the product. Read the chapter "Safety" before you use it.

The signs in the table below mark what needs special attention.

Table: Signs in this manual

| Sign | Meaning |
| --- | --- |
| Warning | Not following this can injure people, damage the equipment or lose data |
| Note | A condition, limit or explanation needed to use the product correctly |

Where the models differ, the text names the models it applies to. What names no model applies to all of them.

The product is improved continually. The latest version of this manual applies.

# Safety

> **Warning:** The terminals of the meter carry dangerous voltage. Only qualified persons may install, replace or service it.

Follow these rules when you install and use the meter:

- Disconnect the supply before you install, replace or service the meter, and make sure that there is no voltage on the terminals.
- Do not exceed the voltage, current and ambient temperature given on the nameplate and in the technical data.
- Do not open the case and do not break the seals.
- Stop using the meter and contact your supplier when the case is damaged, or when there are signs of water or burning.
- Fit and seal the terminal cover before you switch on the supply.

> **Note:** The local rules for electrical safety apply as well.

# Product overview {by_hand}

%% Say in one paragraph what the product is, where it is used and what its main functions are. Fill in the sections below for the product; delete those it does not need.

## Appearance

%% Show the front with the display, keys, indicators, communication ports, seals and terminal cover marked, and explain each in a table.

{{new_figure:the front of the product with the display, keys, indicators, communication ports, seals and terminal cover marked}}

Figure: Front view

## Nameplate

%% Explain each entry of the nameplate: model, accuracy class, voltage, current, frequency, pulse constant, serial number.

# Technical data {generated}

%% List the data in tables: item, value, unit or condition. Separate tables for electrical data, environment, clock, memory and dimensions. Only values the requirement list or the code supports.

# Installation and wiring {by_hand}

%% Follow the order of the work: checks before installation, mounting, wiring, checks after power-up. Show a wiring diagram for each type of connection and explain what each terminal is for.

## Installation steps

1. Compare the model and nameplate with the voltage, current and type of connection on site.
2. Disconnect the supply and make sure that there is no voltage on the terminals.
3. Mount the meter upright in its place.
4. Connect the wires as the wiring diagram shows and tighten the terminal screws.
5. Fit and seal the terminal cover.
6. Switch on the supply and check the display and the indicators.

## Wiring diagram

{{new_figure:the wiring diagram with the number and purpose of each terminal}}

Figure: Wiring diagram

# Display and keys {generated}

%% In this order: what the display shows and its icons (a table); what each key does; automatic scrolling: which values, how long each, how it starts and stops; looking up values with the keys, as steps; the backlight; the indicators; the display list. One section for each display mode: how to enter it, what it shows, when it ends.

# Metering {generated}

%% Say which energies and instantaneous values are measured, how directions and phases are counted, units and decimals, how and over which period demand is calculated, and the pulse output. Use tables where there are many items.

# Tariffs {generated}

%% Say how many tariffs, day profiles, week profiles, seasons and special days can be set, how the active tariff is found, how the passive calendar takes over, and what happens after a power failure or clock change. Explain the periods of one day with an example.

# Billing and snapshots {generated}

%% Say when billing and snapshots happen, what they store, how many are kept, and how to look up earlier ones. List the time and content of each in a table.

# Load profiles {generated}

%% For each profile: what it records, the default interval and the range it can be set to, how long it lasts, what happens when it is full, and how power failures and clock changes are marked. List the content of each profile in a table.

# Events and alarms {generated}

%% First how events are recorded, which logs there are, how many entries each keeps, and how to read them. Then for the important events when they start, when they end and after which delay. Last the event codes and their meaning in a table.

# Load control {generated}

%% Say when the load is disconnected and connected, what local and remote operation need, how to reconnect by hand (as steps), and how the display shows the present state. Use a warning wherever people could be in danger.

# Communication {generated}

%% One section for each port: what it is for, how to connect, default parameters and the range they can be set to, and how to see that it works. Say which rights reading and setting need, but give no passwords or keys.

# Other functions {generated}

%% Functions that fit none of the chapters above, one section each: purpose, how it works, settings, what to take care of.

# Troubleshooting

The table below lists common faults. When the fault stays, stop using the meter and contact your supplier.

Table: Common faults

| Fault | Possible cause | What to do |
| --- | --- | --- |
| Nothing on the display | No supply, or the voltage is below the operating range | Have a qualified person check the supply and the wiring |
| The energy does not increase | No load, or the current is wired wrongly | Make sure that a load is on, then have a qualified person check the wiring |
| No communication | The cable is not connected, or the parameters do not match | Check the connection and compare the address, baud rate and other parameters |
| The time is wrong | A long power failure, or a low clock battery | Set the time; contact your supplier when it happens again |

# Maintenance and storage

## Routine checks

1. Check that the case, seals and terminal cover are intact.
2. Check that the display is easy to read and shows no alarm.
3. Wipe off dust with a dry, soft cloth. Do not use solvents.

> **Note:** Make sure that the terminal cover is fitted before you clean the meter.

## Transport and storage

- Transport the meter in its original packing and protect it from rain, falls and heavy loads.
- Store it in a dry, ventilated place without corrosive gases.
- After a long time in storage, check the clock and the battery before use.

# Appendix: data objects {generated}

%% When the requirement list has an object table (such as OBIS codes), list code, name, unit and access rights. Without one, this chapter is not written.
`,
};
