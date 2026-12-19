import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defaultTools, ToolRegistry, toolJsonSchema } from '../../src/tool/registry.js';
import { defineTool, PERMISSION_TOOL_KEYS, type ToolDef } from '../../src/tool/types.js';

const tool = (over: Partial<ToolDef> = {}): ToolDef =>
  defineTool({
    name: 'demo_tool',
    description: 'A demo.',
    input: z.object({ path: z.string().describe('file path'), limit: z.number().int().optional() }),
    category: 'read',
    readOnly: true,
    permissionKey: (i) => ({ tool: 'read', value: i.path }),
    execute: async () => ({ output: '' }),
    ...over,
  });

describe('ToolRegistry ([S08] §1)', () => {
  it('register / get / list, and refuses tools that break the contract', () => {
    const r = new ToolRegistry([tool()]);
    expect(r.get('demo_tool')?.name).toBe('demo_tool');
    expect(r.list()).toHaveLength(1);
    expect(() => r.register(tool())).toThrow('Tool "demo_tool" is registered twice.');
    expect(() => r.register(tool({ name: 'DemoTool' }))).toThrow('needs a snake_case name');
    expect(() => r.register(tool({ name: 'x', description: ' ' }))).toThrow('needs a model-facing description');
    expect(() => r.register(tool({ name: 'y', category: 'weird' as never }))).toThrow('unknown category');
    expect(() => r.register(tool({ name: 'z', input: z.string() }))).toThrow('input must be an object schema');
    r.register(tool({ name: 'mcp__github__create_issue', category: 'mcp' }));
  });

  it('Zod → JSON schema for providers (no $schema; descriptions and optional fields kept)', () => {
    expect(toolJsonSchema(tool())).toEqual({
      type: 'object',
      properties: {
        path: { type: 'string', description: 'file path' },
        limit: { type: 'integer', minimum: expect.any(Number), maximum: expect.any(Number) },
      },
      required: ['path'],
      additionalProperties: false,
    });
  });

  it('modelTools applies schema quirks for matching models only', () => {
    const r = new ToolRegistry([tool()]);
    const quirk = {
      id: 'no-additional-properties',
      description: 'test',
      matches: (ref: string) => ref.startsWith('google/'),
      toolSchema: ({ additionalProperties: _a, ...s }: Record<string, unknown>) => s,
    };
    expect(r.modelTools('google/gemini', [quirk])[0]?.inputSchema).not.toHaveProperty('additionalProperties');
    expect(r.modelTools('openai/gpt-5', [quirk])[0]?.inputSchema).toHaveProperty('additionalProperties', false);
  });

  it('every built-in tool meets the contract and uses a known permission key ([S10] §4)', () => {
    const r = new ToolRegistry(defaultTools());
    for (const t of r.list()) {
      expect(t.description.length).toBeGreaterThan(10);
      expect(typeof t.readOnly).toBe('boolean');
      const sample = t.input.safeParse({}).success
        ? {}
        : {
            path: 'a',
            command: 'x',
            content: '',
            old_string: 'a',
            new_string: 'b',
            pattern: 'x',
            edits: [{ old_string: 'a', new_string: 'b' }],
            id: 'bash_1',
            todos: [],
            question: 'q?',
            patch: '*** Begin Patch\n*** End Patch',
          };
      const key = t.permissionKey(
        t.input.parse(
          Object.fromEntries(Object.entries(sample).filter(([k]) => k in (toolJsonSchema(t).properties as object))),
        ),
      );
      expect(PERMISSION_TOOL_KEYS).toContain(key.tool);
    }
  });
});
