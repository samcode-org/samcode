/**
 * `ToolRegistry` ([S05] §4, [S08] §1): tool definitions, their provider-facing JSON schemas and
 * renderer metadata. `register` checks each tool against the contract.
 */

import { z } from 'zod';
import type { ModelRef } from '../api/types.js';
import { applySchemaQuirks, type JsonSchema, QUIRKS, type Quirk } from '../provider/quirks.js';
import { SamCodeError } from '../util/errors.js';
import { applyPatchTool } from './apply_patch/index.js';
import { askUserTool } from './ask_user/index.js';
import { createBashTool } from './bash/index.js';
import { bashKillTool } from './bash_kill/index.js';
import { bashOutputTool } from './bash_output/index.js';
import { editTool } from './edit/index.js';
import { createGlobTool } from './glob/index.js';
import { createGrepTool } from './grep/index.js';
import { createListTool } from './list/index.js';
import { multiEditTool } from './multi_edit/index.js';
import { readTool } from './read/index.js';
import type { ToolOptions } from './shared/options.js';
import { todoReadTool, todoWriteTool } from './todo/index.js';
import type { ToolCategory, ToolDef } from './types.js';
import { writeTool } from './write/index.js';

const NAME = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$|^mcp__[A-Za-z0-9_-]+__[A-Za-z0-9_-]+$/;
const CATEGORIES: readonly ToolCategory[] = ['read', 'edit', 'execute', 'network', 'meta', 'mcp'];

/** Zod input → JSON schema for providers: an object schema, no `$schema`, no extra properties. */
export function toolJsonSchema(tool: ToolDef): JsonSchema {
  const { $schema: _drop, ...schema } = z.toJSONSchema(tool.input, {
    io: 'input',
    unrepresentable: 'any',
  }) as JsonSchema;
  if (schema.type !== 'object') {
    throw new SamCodeError('INTERNAL', `Tool "${tool.name}" input must be an object schema.`);
  }
  // Input mode keeps defaulted fields optional; tell the model not to invent extra arguments.
  return { ...schema, additionalProperties: false };
}

export interface ModelTool {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export class ToolRegistry {
  readonly #tools = new Map<string, ToolDef>();

  constructor(tools: readonly ToolDef[] = []) {
    for (const t of tools) this.register(t);
  }

  register(tool: ToolDef): void {
    const bad = (why: string) => new SamCodeError('INTERNAL', `Tool "${tool.name}" ${why}.`);
    if (!NAME.test(tool.name)) throw bad('needs a snake_case name');
    if (this.#tools.has(tool.name)) throw bad('is registered twice');
    if (tool.description.trim() === '') throw bad('needs a model-facing description');
    if (!CATEGORIES.includes(tool.category)) throw bad(`has an unknown category "${tool.category}"`);
    if (typeof tool.permissionKey !== 'function' || typeof tool.execute !== 'function')
      throw bad('is missing permissionKey/execute');
    toolJsonSchema(tool); // throws if the input is not an object schema
    this.#tools.set(tool.name, tool);
  }

  get(name: string): ToolDef | undefined {
    return this.#tools.get(name);
  }

  /** Return a new `ToolRegistry` containing only tools matching `predicate`. */
  filter(predicate: (tool: ToolDef) => boolean): ToolRegistry {
    const out = new ToolRegistry();
    for (const t of this.#tools.values()) {
      if (predicate(t)) out.#tools.set(t.name, t);
    }
    return out;
  }

  /** Remove a tool by name (used when disconnecting MCP servers). */
  unregister(name: string): boolean {
    return this.#tools.delete(name);
  }

  list(): ToolDef[] {
    return [...this.#tools.values()];
  }

  /** Tools as the model sees them, with per-model schema quirks applied. */
  modelTools(ref: ModelRef, quirks: readonly Quirk[] = QUIRKS): ModelTool[] {
    return this.list().map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: applySchemaQuirks(ref, toolJsonSchema(t), quirks),
    }));
  }
}

/** The built-in tool set. */
export function defaultTools(options: ToolOptions = {}): ToolDef[] {
  return [
    readTool,
    createListTool(options),
    createGlobTool(options),
    createGrepTool(options),
    editTool,
    multiEditTool,
    writeTool,
    applyPatchTool,
    createBashTool(options),
    bashOutputTool,
    bashKillTool,
    todoWriteTool,
    todoReadTool,
    askUserTool,
  ];
}
