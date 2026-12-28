/**
 * Editing data from the inspector: a property set or removed, a node or relationship deleted. A source that
 * can write offers a `GraphEditor`; this file has what they share: reading a typed value from what the person
 * typed, and the Cypher of each edit (plain functions of their inputs, so tests check the text).
 */
import type { CypherDialect, Statement } from "./cypher";
import { cypherName, type Value } from "./model";

export interface ElementRef {
  kind: "node" | "rel";
  id: string;
}

/** The property values the inspector edits: the scalar ones. Lists, maps, dates and points are shown, not edited. */
export type ScalarValue = Extract<Value, { type: "Boolean" | "Integer" | "Float" | "String" }>;
export type ScalarType = ScalarValue["type"];

export const SCALAR_TYPES: ScalarType[] = ["String", "Integer", "Float", "Boolean"];

export interface GraphEditor {
  setProperty(element: ElementRef, key: string, value: ScalarValue): Promise<void>;
  removeProperty(element: ElementRef, key: string): Promise<void>;
  /** Deletes a relationship, or a node with its relationships. */
  remove(element: ElementRef): Promise<void>;
}

export const isScalar = (v: Value): v is ScalarValue => v.type === "Boolean" || v.type === "Integer" || v.type === "Float" || v.type === "String";

/** The type typed text reads as when nothing says: `true`, `42`, `1.5`, else text. */
export function guessType(text: string): ScalarType {
  const t = text.trim();
  if (/^(true|false)$/i.test(t)) return "Boolean";
  if (/^[+-]?\d+$/.test(t)) return "Integer";
  if (/^[+-]?(\d+\.\d*|\.\d+|\d+)([eE][+-]?\d+)?$/.test(t)) return "Float";
  return "String";
}

/** What the person typed as a value of `type`, or what is wrong with it. A String keeps its spaces. */
export function parseScalar(text: string, type: ScalarType): { value: ScalarValue } | { error: string } {
  const t = text.trim();
  switch (type) {
    case "String":
      return { value: { type: "String", value: text } };
    case "Boolean":
      if (/^true$/i.test(t)) return { value: { type: "Boolean", value: true } };
      if (/^false$/i.test(t)) return { value: { type: "Boolean", value: false } };
      return { error: "Enter true or false." };
    case "Integer": {
      if (!/^[+-]?\d+$/.test(t)) return { error: "Enter a whole number." };
      let n: bigint;
      try {
        n = BigInt(t);
      } catch {
        return { error: "Enter a whole number." };
      }
      if (n > 9223372036854775807n || n < -9223372036854775808n) return { error: "The number doesn't fit in 64 bits." };
      return { value: { type: "Integer", value: n.toString() } };
    }
    case "Float": {
      const n = Number(t);
      // Not `Number`'s other spellings (`0x10`, `0b11`, `Infinity`).
      if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) || !Number.isFinite(n)) return { error: "Enter a number." };
      return { value: { type: "Float", value: n } };
    }
  }
}

/**
 * The text an editor starts with: the value in full, where the inspector shows a Float rounded, so saving
 * it unchanged writes what was there.
 */
export function editText(value: ScalarValue): string {
  return String(value.value);
}

/** `MATCH` of the element by its ID, as `n` or `r`. Over Bolt 4.4, Neo4j's IDs are integers kept as text. */
function matchElement(element: ElementRef, dialect: CypherDialect): { match: string; v: string } {
  const v = element.kind === "node" ? "n" : "r";
  const id = dialect === "neo4j-bolt" ? `id(${v}) = toInteger($id)` : `elementId(${v}) = $id`;
  return { match: `MATCH ${element.kind === "node" ? "(n)" : "()-[r]->()"} WHERE ${id}`, v };
}

/**
 * Sets one property. The value travels as a parameter; a 64-bit integer as its digits, turned back with
 * `toInteger`, so one past 2^53 arrives exact. A Float goes through `toFloat`: JSON writes 2.0 as `2`, which
 * the database would store as an Integer. `RETURN count(*)` says whether the element was found.
 */
export function setPropertyStatement(element: ElementRef, key: string, value: ScalarValue, dialect: CypherDialect = "neo4j"): Statement {
  const { match, v } = matchElement(element, dialect);
  const sent = value.type === "Integer" ? "toInteger($value)" : value.type === "Float" ? "toFloat($value)" : "$value";
  return {
    statement: `${match} SET ${v}.${cypherName(key)} = ${sent} RETURN count(*) AS changed`,
    parameters: { id: element.id, value: value.value },
  };
}

export function removePropertyStatement(element: ElementRef, key: string, dialect: CypherDialect = "neo4j"): Statement {
  const { match, v } = matchElement(element, dialect);
  return { statement: `${match} REMOVE ${v}.${cypherName(key)} RETURN count(*) AS changed`, parameters: { id: element.id } };
}

export function deleteStatement(element: ElementRef, dialect: CypherDialect = "neo4j"): Statement {
  const { match, v } = matchElement(element, dialect);
  return { statement: `${match} ${element.kind === "node" ? "DETACH DELETE" : "DELETE"} ${v} RETURN count(*) AS changed`, parameters: { id: element.id } };
}
