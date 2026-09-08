/**
 * Tool lanes.
 *
 * A stage may only reach the tools in its lane. This is not defensive tidiness:
 * L3 must be wardrobe-agnostic, and the cheapest way to guarantee that is to
 * make it impossible for L3 to read the wardrobe at all.
 *
 * L4 has no lane. It is pure functions over records and never calls a model.
 */

export const TOOL_NAMES = [
  'read_itinerary',
  'read_research',
  'read_profile',
  'read_wardrobe',
  'read_decisions',
  'write_itinerary',
  'write_research',
  'write_profile',
  'ask_user',
  'record_decision',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export type StageId = 'L1' | 'L2.0' | 'L2.1' | 'L3' | 'L4' | 'L5';

export const LANES: Record<StageId, readonly ToolName[]> = {
  // Extraction plus elicitation. No research, no wardrobe.
  L1: ['write_itinerary', 'ask_user'],
  // Conditions research. Reads the itinerary to know what to research.
  'L2.0': ['read_itinerary', 'write_research'],
  // Logistics research: laundry, storage, rental, what each leg supplies.
  'L2.1': ['read_itinerary', 'write_research'],
  // Synthesis. Deliberately has no read_wardrobe — slots describe function,
  // never products and never counts, and the lane is what enforces it.
  L3: ['read_itinerary', 'read_research', 'write_profile'],
  // Deterministic code. If this list ever stops being empty, the attribute
  // vocabulary got too loose and that is what needs fixing.
  L4: [],
  // Conversation over the gap list.
  L5: ['read_itinerary', 'read_research', 'read_profile', 'read_wardrobe', 'read_decisions', 'ask_user', 'record_decision'],
};

export function assertInLane(stage: StageId, tool: ToolName): void {
  if (!LANES[stage].includes(tool)) {
    throw new Error(
      `${stage} may not call ${tool}. Its lane is [${LANES[stage].join(', ') || 'none'}].`,
    );
  }
}
