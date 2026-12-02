/**
 * The MCP server: gold data and trip state, served read-only to an AI client.
 *
 * Input shapes are deliberately lenient (every field an optional string that
 * cannot fail to parse) and the handlers validate. CLAUDE.md, "A tool declares
 * a lenient shape and validates in the handler": the SDK rejects bad input
 * before the handler runs, with a raw Zod dump the model then has to read. A
 * handler can say instead which field is missing and where to find it.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { ToolError, firstLine, type McpContext } from './context.js';
import { getCoverage, getGaps, getItinerary, getLineage, getResearch, listTrips } from './tools-trip.js';
import { getConditions, getDataQuality, getReadiness, getSnowExposure } from './tools-data.js';
import { describeOntology } from '../ontology/describe.js';

/** An optional string whose parse cannot fail. The catch takes no argument, so it survives JSON Schema conversion. */
const str = (description: string) => z.string().optional().catch(() => undefined).describe(description);

const TRIP = str('Trip id, from list_trips.');
const LEG = str('Leg id, from get_itinerary.');

type Handler = (args: Record<string, unknown>) => unknown;

export interface ToolDef {
  name: string;
  description: string;
  shape: Record<string, z.ZodType>;
  handler: (ctx: McpContext) => Handler;
}

export const TOOLS: ToolDef[] = [
  { name: 'get_readiness', description: 'Start here for "am I ready for this trip?". The verdict, the buy list grouped by where to get each thing (before you go, there, rent), items owned but short, unresolved resorts and open questions, research that disagrees with the data, the data sources and their caveats, and which parts are low confidence. The same answer as the trip page and the checklist export.',
    shape: { tripId: TRIP }, handler: (ctx) => (a) => getReadiness(ctx, a) },
  { name: 'list_trips', description: 'Every trip in state: id, name, dates, legs, which legs are ski legs, whether a plan exists.',
    shape: {}, handler: (ctx) => () => listTrips(ctx) },
  { name: 'get_itinerary', description: 'A trip\'s META, legs and days, as L1 wrote them.',
    shape: { tripId: TRIP }, handler: (ctx) => (a) => getItinerary(ctx, a) },
  { name: 'get_gaps', description: 'The gap list L4 wrote: each short capability with its disposition (buy_before, buy_en_route, rent, substitute, accept_risk), the quantity basis behind it, and any decision that overrides it.',
    shape: { tripId: TRIP }, handler: (ctx) => (a) => getGaps(ctx, a) },
  { name: 'get_coverage', description: 'Per capability slot and day: matched (an owned item answers it), gap (nothing owned does) or provided_on_site (the leg supplies it), with the matched items. Without slot/dayId: the whole grid, compact. With them: each cell\'s rationale, confidence and which stage wrote it.',
    shape: { tripId: TRIP, slot: str('Optional capability slot, e.g. "waterproof_shell".'), dayId: str('Optional day id, e.g. "d08".') },
    handler: (ctx) => (a) => getCoverage(ctx, a) },
  { name: 'get_research', description: 'Research findings with confidence and as_of, newest first; older records are still listed. Without legId or topic, an index of what exists.',
    shape: { tripId: TRIP, legId: LEG, topic: str('Optional topic or topic prefix, e.g. "conditions" or "logistics:laundry".') },
    handler: (ctx) => (a) => getResearch(ctx, a) },
  { name: 'get_lineage', description: 'Who wrote something and when. A trip-state key ("TRIP#<tripId>#MATCH") gives the stage and timestamp; a warehouse table ("gold.dim_resort") gives the SQL file that builds it and the tables it reads.',
    shape: { key: str('A trip-state key or a gold./silver. table name.') }, handler: (ctx) => (a) => getLineage(ctx, a) },
  { name: 'get_conditions', description: 'For one ski leg: the matched resort, dataset values (monthly snow cover, daily snowfall by month, elevations), the leg\'s conditions research, and a verdict per comparison (agree, disagree, or not_comparable when research states a different quantity, such as village elevation against the lowest lift), side by side.',
    shape: { tripId: TRIP, legId: LEG }, handler: (ctx) => (a) => getConditions(ctx, a) },
  { name: 'get_data_quality', description: 'Dataset card, license, and quarantine counts by rule, for one source or all of them.',
    shape: { source: str('Optional: "ski-resorts" or "resort-daily-snowfall".') }, handler: (ctx) => (a) => getDataQuality(ctx, a) },
  { name: 'get_snow_exposure', description: 'For one ski leg: the snow line in each of its months (method base_depth, or cover_estimate at low confidence), whether the village is above it, which days are on snow, and each day\'s coverage status. Missing data gives no snow line, never a guess.',
    shape: { tripId: TRIP, legId: LEG }, handler: (ctx) => (a) => getSnowExposure(ctx, a) },
  { name: 'get_ontology', description: 'The semantic layer: classes, the relationships between them, attributes, the closed vocabularies (activity types, climate bands, capability slots) with their values, and the competency questions written against it.',
    shape: {}, handler: () => () => describeOntology() },
];

export function createServer(ctx: McpContext): McpServer {
  const server = new McpServer({ name: 'backpacking-agent-data', version: '1.0.0' });
  for (const t of TOOLS) {
    const run = t.handler(ctx);
    server.registerTool(
      t.name,
      { description: t.description, inputSchema: t.shape, annotations: { readOnlyHint: true, openWorldHint: false } },
      async (args: Record<string, unknown>) => {
        try {
          const result = await run(args ?? {});
          return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          const text = err instanceof ToolError ? err.message : `${t.name} failed: ${firstLine(err)}`;
          return { isError: true, content: [{ type: 'text' as const, text }] };
        }
      },
    );
  }
  server.registerPrompt(
    READINESS_PROMPT.name,
    { title: 'Am I ready for this trip?', description: READINESS_PROMPT.description, argsSchema: { tripId: z.string().describe('Trip id, from list_trips.') } },
    ({ tripId }) => ({
      messages: [{ role: 'user' as const, content: { type: 'text' as const, text: READINESS_PROMPT.text(tripId) } }],
    }),
  );
  return server;
}

/** The ready-made question Claude Desktop lists. Exported so a test can read exactly what is sent. */
export const READINESS_PROMPT = {
  name: 'trip-readiness',
  description: 'Am I ready for this trip, and what do I still need? Uses get_readiness, and conditions or data quality only where it flags uncertainty.',
  text: (tripId: string) =>
    `Am I ready for this trip (${tripId})? Use get_readiness first, then get_conditions or get_data_quality only if the readiness result says something is uncertain. Say what to buy, where, and how sure you are.`,
};
