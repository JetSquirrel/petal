/**
 * Short names for a property graph whose labels, relationship types and property keys are IRIs, as RDF loaded into
 * Neptune Analytics and NeptuneMemory's graphs have them: `http://www.w3.org/2004/02/skos/core#Concept` is shown as
 * `skos:Concept`, and written back in full in the queries Petal sends.
 */
const PREFIXES: [prefix: string, namespace: string][] = [
  ["rdf", "http://www.w3.org/1999/02/22-rdf-syntax-ns#"],
  ["rdfs", "http://www.w3.org/2000/01/rdf-schema#"],
  ["xsd", "http://www.w3.org/2001/XMLSchema#"],
  ["owl", "http://www.w3.org/2002/07/owl#"],
  ["skos", "http://www.w3.org/2004/02/skos/core#"],
  ["dcterms", "http://purl.org/dc/terms/"],
  ["foaf", "http://xmlns.com/foaf/0.1/"],
  ["prov", "http://www.w3.org/ns/prov#"],
  ["oa", "http://www.w3.org/ns/oa#"],
  ["org", "http://www.w3.org/ns/org#"],
  ["as", "https://www.w3.org/ns/activitystreams#"],
  ["iana", "http://www.iana.org/assignments/relation/"],
  ["schema", "https://schema.org/"],
  ["ibis", "https://vocab.methodandstructure.com/ibis#"],
  ["memory", "http://aws.amazon.com/neptune/memory/vocab#"],
];
const NAMESPACES = new Map(PREFIXES);

/** Strings, comments and backticked names (the group): only names outside strings and comments are rewritten. */
const CYPHER_NAMES = /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\/|`((?:[^`]|``)*)`/g;

function fullForm(name: string): string | null {
  const m = /^([a-z]+):([^/#:]+)$/.exec(name);
  const namespace = m && NAMESPACES.get(m[1]);
  return namespace ? namespace + m[2] : null;
}

export class IriNames {
  /** Names the graph really holds in the short form, which therefore can't stand for an IRI. */
  private readonly literal = new Set<string>();

  /** Notes the names as the graph has them, before any is shortened. */
  note(names: Iterable<string>) {
    for (const name of names) if (fullForm(name)) this.literal.add(name);
  }

  short(name: string): string {
    for (const [prefix, namespace] of PREFIXES) {
      if (!name.startsWith(namespace)) continue;
      const short = `${prefix}:${name.slice(namespace.length)}`;
      return fullForm(short) === name && !this.literal.has(short) ? short : name;
    }
    return name;
  }

  full(name: string): string {
    return this.literal.has(name) ? name : fullForm(name) ?? name;
  }

  /** The statement with its backticked short names written in full. */
  expand(statement: string): string {
    return statement.replace(CYPHER_NAMES, (all: string, name?: string) => (name === undefined ? all : `\`${this.full(name)}\``));
  }

  /** The text with its backticked IRIs shortened: a column's heading, which is the expression as it was sent. */
  shorten(text: string): string {
    return text.replace(CYPHER_NAMES, (all: string, name?: string) => (name === undefined ? all : `\`${this.short(name)}\``));
  }
}
