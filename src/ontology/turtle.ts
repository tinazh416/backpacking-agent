/**
 * Just enough Turtle writing for the exporter and the vocabulary generator.
 * Every output is parsed back by oxigraph in the tests, so a quoting mistake
 * fails there rather than in a client.
 */

export const NS = {
  tr: 'urn:backpacking-agent:travel#',
  act: 'urn:backpacking-agent:activity_type#',
  climate: 'urn:backpacking-agent:climate_band#',
  slot: 'urn:backpacking-agent:slot#',
  src: 'urn:backpacking-agent:source#',
  rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  owl: 'http://www.w3.org/2002/07/owl#',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
} as const;

export const PREFIXES = Object.entries(NS).map(([p, iri]) => `@prefix ${p}: <${iri}> .`).join('\n');

export function str(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`;
}

export const num = (n: number) => (Number.isInteger(n) ? `${n}` : `"${n}"^^xsd:decimal`);
export const date = (d: string) => `"${d}"^^xsd:date`;
export const bool = (b: boolean) => (b ? 'true' : 'false');

/** An IRI for an instance. Segments are percent-encoded so any id is safe. */
export function iri(...parts: string[]): string {
  return `<urn:backpacking-agent:${parts.map((p) => encodeURIComponent(p)).join(':')}>`;
}

/** One subject and its predicate-object pairs; undefined/null objects are dropped. */
export function subject(s: string, pairs: [string, string | string[] | null | undefined][]): string {
  const lines = pairs.flatMap(([p, o]) => {
    if (o === null || o === undefined) return [];
    const objs = Array.isArray(o) ? o : [o];
    return objs.length ? [`  ${p} ${objs.join(', ')}`] : [];
  });
  // A subject with nothing to say is no statement at all, and "<s> ." is not Turtle.
  if (lines.length === 0) return '';
  return `${s}\n${lines.join(' ;\n')} .\n`;
}
