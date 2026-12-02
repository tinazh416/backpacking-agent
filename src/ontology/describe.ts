/**
 * The ontology's shape, read from ontology/travel.ttl by SPARQL: classes,
 * relationships between them, attributes, and the closed vocabularies with
 * their values. What get_ontology returns.
 */

import { listQueries, runQuery, storeFor, QUERIES_DIR } from './sparql.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const P = `PREFIX tr: <urn:backpacking-agent:travel#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX owl: <http://www.w3.org/2002/07/owl#>`;

const local = (iri: string) => iri.replace(/^.*[#:]/, '');

export function describeOntology() {
  const store = storeFor();
  const classes = runQuery(store, `${P}
    SELECT ?c ?label ?comment ?parent WHERE {
      ?c a owl:Class ; rdfs:label ?label . OPTIONAL { ?c rdfs:comment ?comment } OPTIONAL { ?c rdfs:subClassOf ?parent }
    } ORDER BY ?c`);
  const props = (kind: string) => runQuery(store, `${P}
    SELECT ?p ?domain ?range ?comment WHERE {
      ?p a owl:${kind} . OPTIONAL { ?p rdfs:domain ?domain } OPTIONAL { ?p rdfs:range ?range } OPTIONAL { ?p rdfs:comment ?comment }
    } ORDER BY ?p`);
  const vocab = runQuery(store, `${P}
    SELECT ?class (GROUP_CONCAT(?code; SEPARATOR=",") AS ?values) WHERE {
      VALUES ?class { tr:ActivityType tr:ClimateBand tr:CapabilitySlot } ?v a ?class ; tr:code ?code .
    } GROUP BY ?class ORDER BY ?class`);
  return {
    namespace: 'urn:backpacking-agent:travel#',
    file: 'ontology/travel.ttl',
    classes: classes.map((c) => ({
      class: local(c.c), label: c.label, comment: c.comment ?? null, subclass_of: c.parent ? local(c.parent) : null,
    })),
    relationships: props('ObjectProperty').map((p) => ({
      property: local(p.p), from: p.domain ? local(p.domain) : null, to: p.range ? local(p.range) : null, comment: p.comment ?? null,
    })),
    attributes: props('DatatypeProperty').map((p) => ({
      property: local(p.p), of: p.domain ? local(p.domain) : null, comment: p.comment ?? null,
    })),
    vocabularies: Object.fromEntries(vocab.map((v) => [local(v.class), v.values.split(',').sort()])),
    competency_questions: listQueries().map((q) => ({
      file: `ontology/queries/${q}`,
      question: readFileSync(join(QUERIES_DIR, q), 'utf8').split('\n').filter((l) => l.startsWith('# '))
        .map((l) => l.slice(2)).join(' ').split(/(?<=\?)\s/)[0],
    })),
    how_to_query: 'npm run ontology:export <tripId> writes instance triples; npm run ontology:query <tripId> runs the questions.',
  };
}
