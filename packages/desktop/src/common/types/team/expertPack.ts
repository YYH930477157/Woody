/**
 * @license
 * Copyright 2025 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  DEFAULT_EXPERT_GUARDRAILS,
  normalizeTeamGuardrails,
  type TeamGuardrails,
  type TeamMemberWritePolicy,
} from './governance';
import {
  EXPERT_NAME_MAX,
  EXPERT_SUMMARY_MAX,
  expertIssue,
  isExpertId,
  MODULE_EXPERTS_LIMIT,
  normalizeExpertPath,
  type ModuleExpert,
} from './moduleExperts';

export const EXPERT_PACK_FILE = 'pack.json';
export const EXPERT_PACK_SCHEMA_VERSION = 1 as const;
export const EXPERT_PACK_MAX_BYTES = 64 * 1024;

export type ExpertPackRoleTemplate = {
  role_name: string;
  skills?: string[];
  write_policy?: TeamMemberWritePolicy;
  resource_locks?: string[];
};

export type ExpertPackExpertTemplate = ModuleExpert & {
  builtin_assistant?: string;
  skills?: string[];
};

/** Portable Agency-style domain blueprint for assembling a Module Experts team. */
export type ExpertPackManifest = {
  schema_version: typeof EXPERT_PACK_SCHEMA_VERSION;
  id: string;
  name: string;
  description: string;
  domain?: string;
  dispatcher: ExpertPackRoleTemplate;
  verifier: ExpertPackRoleTemplate;
  default_experts: ExpertPackExpertTemplate[];
  shared?: string[];
  default_guardrails?: TeamGuardrails;
};

export type ExpertPackSource = 'builtin' | 'project' | 'user';

export type ExpertPackEntry = {
  source: ExpertPackSource;
  file?: string;
  manifest: ExpertPackManifest;
};

export type ExpertPacksState = {
  packs: ExpertPackEntry[];
  projectPackFile: string;
  projectPackId?: string;
  warnings: string[];
};

/** Official built-in domain packs shipped with Woody. */
export const BUILTIN_EXPERT_PACKS: readonly ExpertPackManifest[] = [
  {
    schema_version: 1,
    id: 'smart-meter-dlms',
    name: '智能电表固件团队 (DLMS / RTOS)',
    description: 'C/C++ RTOS 智能电表研发蓝图：电表总管 + 告警/曲线/显示/状态专家 + 硬件验证员。',
    domain: 'embedded-meter',
    dispatcher: {
      role_name: '电表总管',
      skills: ['woody-meter-business'],
      write_policy: { mode: 'scoped', writable_paths: [], auxiliary_writable_paths: ['.woody/'] },
    },
    verifier: {
      role_name: '固件验证员',
      write_policy: { mode: 'readonly' },
      resource_locks: ['hardware:flash', 'hardware:serial'],
    },
    default_experts: [
      {
        id: 'alarm',
        name: '告警专家',
        summary: '告警与防窃电检测、阈值与延时参数、事件代码、事件记录与计数',
        paths: ['src/alarm/'],
        builtin_assistant: 'woody-alarm-expert',
        skills: ['woody-module-expert'],
      },
      {
        id: 'profile',
        name: '曲线专家',
        summary: '负荷曲线捕获/存储/读取/复位、结算日调度、冻结与结算曲线',
        paths: ['src/profile/'],
        builtin_assistant: 'woody-profile-expert',
        skills: ['woody-module-expert'],
      },
      {
        id: 'display',
        name: '显示专家',
        summary: '显示列表、轮显与按键、显示格式、图标与段码屏驱动',
        paths: ['src/display/'],
        builtin_assistant: 'woody-display-expert',
        skills: ['woody-module-expert'],
      },
      {
        id: 'status',
        name: '状态专家',
        summary: '状态位定义、汇总、锁存与清除及对外状态查询接口',
        paths: ['src/status/'],
        builtin_assistant: 'woody-status-expert',
        skills: ['woody-module-expert'],
      },
    ],
    shared: ['src/task_table.c', 'include/common.h'],
    default_guardrails: { ...DEFAULT_EXPERT_GUARDRAILS },
  },
  {
    schema_version: 1,
    id: 'embedded-mcu-rtos',
    name: '通用嵌入式 MCU / RTOS 固件团队',
    description: '适用于车规/工控/物联网 MCU 项目的模块分工：驱动、协议栈、应用状态机与非易失存储。',
    domain: 'embedded-mcu',
    dispatcher: {
      role_name: '系统总管',
      write_policy: { mode: 'scoped', writable_paths: [], auxiliary_writable_paths: ['.woody/'] },
    },
    verifier: {
      role_name: '固件验证员',
      write_policy: { mode: 'readonly' },
      resource_locks: ['hardware:flash', 'hardware:serial'],
    },
    default_experts: [
      {
        id: 'drivers',
        name: '驱动专家',
        summary: '外设 HAL/BSP 驱动、中断回调、DMA 与硬件时钟初始化',
        paths: ['drivers/'],
        skills: ['woody-module-expert'],
      },
      {
        id: 'protocol',
        name: '协议专家',
        summary: '通信帧解析、报文编解码、超时重传与主机命令分发',
        paths: ['protocol/'],
        skills: ['woody-module-expert'],
      },
      {
        id: 'storage',
        name: '存储专家',
        summary: 'NVM / EEPROM / Flash 参数布局、掉电保存与版本迁移兼容',
        paths: ['storage/'],
        skills: ['woody-module-expert'],
      },
      {
        id: 'app-core',
        name: '应用专家',
        summary: '核心业务状态机、任务调度逻辑与跨模块协同流程',
        paths: ['app/'],
        skills: ['woody-module-expert'],
      },
    ],
    shared: ['include/config.h'],
    default_guardrails: { ...DEFAULT_EXPERT_GUARDRAILS },
  },
  {
    schema_version: 1,
    id: 'fullstack-service',
    name: '模块化全栈服务团队',
    description: '适用于 TypeScript / Rust / Go 服务的模块化开发：接口层、领域逻辑、存储层与前端界面。',
    domain: 'fullstack',
    dispatcher: {
      role_name: '架构总管',
      write_policy: { mode: 'scoped', writable_paths: [], auxiliary_writable_paths: ['.woody/'] },
    },
    verifier: {
      role_name: '质量验证员',
      write_policy: { mode: 'readonly' },
    },
    default_experts: [
      {
        id: 'api',
        name: '接口专家',
        summary: 'HTTP/RPC 路由、参数校验、鉴权中间件与对外契约',
        paths: ['src/api/'],
        skills: ['woody-module-expert'],
      },
      {
        id: 'domain',
        name: '领域专家',
        summary: '核心业务规则、状态流转与领域服务编排',
        paths: ['src/domain/'],
        skills: ['woody-module-expert'],
      },
      {
        id: 'data',
        name: '数据专家',
        summary: '数据库 Schema、迁移脚本、仓储查询与缓存策略',
        paths: ['src/data/'],
        skills: ['woody-module-expert'],
      },
      {
        id: 'ui',
        name: '前端专家',
        summary: '页面交互、组件状态、样式规范与国际化文案',
        paths: ['src/ui/'],
        skills: ['woody-module-expert'],
      },
    ],
    shared: ['src/shared/'],
    default_guardrails: { ...DEFAULT_EXPERT_GUARDRAILS },
  },
];

function isSafeProjectPath(value: string): boolean {
  if (!value || value.startsWith('/') || /^[a-zA-Z]:/.test(value)) return false;
  return !value.split('/').some((segment) => segment === '..');
}

function stringList(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${field} must be a list of strings`);
  }
  return [...new Set(value.map((s) => s.trim()).filter(Boolean))];
}

function pathList(value: unknown, field: string): string[] {
  const items = stringList(value, field).map(normalizeExpertPath).filter(Boolean);
  if (!items.every(isSafeProjectPath)) throw new Error(`${field} contains an invalid path`);
  return [...new Set(items)];
}

function parseRoleTemplate(raw: unknown, field: string): ExpertPackRoleTemplate {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${field} must be an object`);
  }
  const r = raw as Record<string, unknown>;
  const roleName = typeof r.role_name === 'string' ? r.role_name.trim() : '';
  if (!roleName || roleName.length > EXPERT_NAME_MAX) {
    throw new Error(`${field}.role_name must be 1..${EXPERT_NAME_MAX} characters`);
  }
  const skills = stringList(r.skills, `${field}.skills`);
  const resourceLocks = stringList(r.resource_locks, `${field}.resource_locks`);
  return {
    role_name: roleName,
    ...(skills.length ? { skills } : {}),
    ...(resourceLocks.length ? { resource_locks: resourceLocks } : {}),
  };
}

/** Validates and normalizes an untrusted JSON object into a canonical `ExpertPackManifest`. */
export function validateExpertPack(raw: unknown): ExpertPackManifest {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Expert pack must be a JSON object');
  }
  const r = raw as Record<string, unknown>;
  if (r.schema_version !== EXPERT_PACK_SCHEMA_VERSION) {
    throw new Error(`Unsupported schema_version; expected ${EXPERT_PACK_SCHEMA_VERSION}`);
  }
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!isExpertId(id)) throw new Error('Invalid pack id');
  const name = typeof r.name === 'string' ? r.name.trim() : '';
  if (!name || name.length > 60) throw new Error('Pack name must be 1..60 characters');
  const description = typeof r.description === 'string' ? r.description.trim() : '';
  if (description.length > EXPERT_SUMMARY_MAX) {
    throw new Error(`Pack description must be at most ${EXPERT_SUMMARY_MAX} characters`);
  }

  const dispatcher = parseRoleTemplate(r.dispatcher, 'dispatcher');
  const verifier = parseRoleTemplate(r.verifier, 'verifier');

  if (!Array.isArray(r.default_experts) || r.default_experts.length === 0) {
    throw new Error('default_experts must be a non-empty list');
  }
  if (r.default_experts.length > MODULE_EXPERTS_LIMIT) {
    throw new Error(`At most ${MODULE_EXPERTS_LIMIT} default_experts`);
  }

  const validatedExperts: ExpertPackExpertTemplate[] = [];
  for (const [index, entry] of r.default_experts.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`default_experts[${index}] must be an object`);
    }
    const item = entry as Record<string, unknown>;
    const paths = pathList(item.paths, `default_experts[${index}].paths`);
    const expert: ExpertPackExpertTemplate = {
      id: typeof item.id === 'string' ? item.id.trim() : '',
      name: typeof item.name === 'string' ? item.name.trim() : '',
      summary: typeof item.summary === 'string' ? item.summary.trim() : '',
      paths,
      ...(typeof item.builtin_assistant === 'string' && item.builtin_assistant.trim()
        ? { builtin_assistant: item.builtin_assistant.trim() }
        : {}),
      ...(item.skills !== undefined ? { skills: stringList(item.skills, `default_experts[${index}].skills`) } : {}),
    };
    const issue = expertIssue(expert, validatedExperts);
    if (issue) throw new Error(`default_experts[${index}] (${expert.id || 'no id'}): invalid ${issue}`);
    validatedExperts.push(expert);
  }

  const shared = pathList(r.shared, 'shared');
  const rawGuardrails =
    r.default_guardrails && typeof r.default_guardrails === 'object' && !Array.isArray(r.default_guardrails)
      ? normalizeTeamGuardrails(r.default_guardrails as TeamGuardrails)
      : undefined;

  return {
    schema_version: EXPERT_PACK_SCHEMA_VERSION,
    id,
    name,
    description,
    ...(typeof r.domain === 'string' && r.domain.trim() ? { domain: r.domain.trim() } : {}),
    dispatcher,
    verifier,
    default_experts: validatedExperts,
    ...(shared.length ? { shared } : {}),
    ...(rawGuardrails && Object.keys(rawGuardrails).length ? { default_guardrails: rawGuardrails } : {}),
  };
}

/** Builds a portable `ExpertPackManifest` from a project's current expert drafts and guardrails. */
export function buildExpertPackManifest(params: {
  id: string;
  name: string;
  description: string;
  dispatcherName: string;
  verifierName: string;
  dispatcherSkills?: string[];
  experts: readonly ModuleExpert[];
  shared?: readonly string[];
  guardrails?: TeamGuardrails;
}): ExpertPackManifest {
  const safeId =
    params.id
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'project-pack';
  return validateExpertPack({
    schema_version: 1,
    id: safeId,
    name: params.name.trim() || safeId,
    description: params.description.trim(),
    dispatcher: {
      role_name: params.dispatcherName.trim() || 'Dispatcher',
      ...(params.dispatcherSkills?.length ? { skills: params.dispatcherSkills } : {}),
    },
    verifier: {
      role_name: params.verifierName.trim() || 'Verifier',
    },
    default_experts: params.experts.map((expert) => ({
      id: expert.id,
      name: expert.name,
      summary: expert.summary,
      paths: [...expert.paths],
      skills: ['woody-module-expert'],
    })),
    shared: params.shared ? [...params.shared] : [],
    default_guardrails: params.guardrails ? normalizeTeamGuardrails(params.guardrails) : undefined,
  });
}
