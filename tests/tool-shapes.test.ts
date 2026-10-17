/**
 * The shape a tool declares has to survive conversion to JSON Schema, because
 * that conversion is what the SDK's MCP server does when the CLI asks for its
 * tool list. When it throws, the server does not fail. It connects, lists no
 * tools, and the stage runs without them: L2 researched a leg, found
 * `write_research` missing, and returned the findings as prose.
 *
 * `lenient()` destructured the catch context, `({ value }) => value`. Zod calls
 * that function with no argument to work out a JSON Schema default, so every
 * `*ToolShape` was unrepresentable, and every stage had lost every tool.
 *
 * The comparison is against the strict schema, not a snapshot: the declared
 * contract, `required` keys included, is supposed to be exactly the enforced
 * one. Shapes are discovered by name, so a new `*ToolShape` is checked without
 * anyone remembering to add it here.
 */

import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as schemas from '../src/schemas.js';

const exported = schemas as unknown as Record<string, unknown>;
const toolShapes = Object.keys(exported).filter((k) => k.endsWith('ToolShape')).sort();

function jsonSchema(schema: z.ZodType, io: 'input' | 'output'): unknown {
  // Round-trip through JSON, which is what reaches the CLI. A `default:
  // undefined` from the catch disappears here and nowhere else.
  return JSON.parse(JSON.stringify(z.toJSONSchema(schema, { io })));
}

describe('tool shapes', () => {
  it('finds the shapes it is meant to guard', () => {
    expect(toolShapes.length).toBeGreaterThanOrEqual(6);
  });

  for (const name of toolShapes) {
    const shape = exported[name] as z.ZodRawShape;
    const strict = exported[name.replace(/ToolShape$/, 'Schema')] as z.ZodObject<z.ZodRawShape>;

    for (const io of ['input', 'output'] as const) {
      it(`${name} declares exactly the strict schema's contract (${io})`, () => {
        expect(strict, `${name} has no matching *Schema export`).toBeDefined();
        expect(jsonSchema(z.object(shape), io)).toEqual(jsonSchema(z.object(strict.shape), io));
      });
    }
  }

  it('still passes an invalid value through to the handler', () => {
    // The case that started it: an empty array the strict schema rejects. The
    // declared shape must hand it on so the handler writes the error.
    const declared = z.object(schemas.researchBatchToolShape);
    const parsed = declared.parse({ findings: [] }) as { findings: unknown[] };
    expect(parsed.findings).toEqual([]);
  });
});
