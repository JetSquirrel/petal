import { expect, test } from "nsh/test";
import { DemoSource } from "./demo";
import { deleteStatement, editText, guessType, parseScalar, removePropertyStatement, setPropertyStatement } from "./edit";
import { valueText } from "./model";

test("typed text reads as the type it looks like, and is checked against the type picked", () => {
  expect(["true", "42", "-7", "1.5", "1e3", "Ada", "", "007x"].map(guessType)).toEqual(["Boolean", "Integer", "Integer", "Float", "Float", "String", "String", "String"]);
  expect(parseScalar(" 9007199254740993 ", "Integer")).toEqual({ value: { type: "Integer", value: "9007199254740993" } });
  expect(parseScalar("9223372036854775808", "Integer")).toEqual({ error: "The number doesn't fit in 64 bits." });
  expect(parseScalar("1.5", "Integer")).toEqual({ error: "Enter a whole number." });
  expect(parseScalar("2", "Float")).toEqual({ value: { type: "Float", value: 2 } });
  expect(parseScalar("", "Float")).toEqual({ error: "Enter a number." });
  expect(parseScalar("0x10", "Float")).toEqual({ error: "Enter a number." });
  expect(parseScalar("-1.5e3", "Float")).toEqual({ value: { type: "Float", value: -1500 } });
  // An editor opens on the whole value, not the six decimals the inspector shows.
  expect(editText({ type: "Float", value: 0.123456789 })).toBe("0.123456789");
  expect(editText({ type: "Float", value: 1e-9 })).toBe("1e-9");
  expect(parseScalar(editText({ type: "Float", value: 1e-9 }), "Float")).toEqual({ value: { type: "Float", value: 1e-9 } });
  expect(parseScalar("TRUE", "Boolean")).toEqual({ value: { type: "Boolean", value: true } });
  expect(parseScalar("yes", "Boolean")).toEqual({ error: "Enter true or false." });
  expect(parseScalar(" 42 ", "String")).toEqual({ value: { type: "String", value: " 42 " } });
});

test("edits are Cypher that finds the element by ID, with names backticked and values in parameters", () => {
  expect(setPropertyStatement({ kind: "node", id: "4:a:1" }, "full `name`", { type: "String", value: "Ada" })).toEqual({
    statement: "MATCH (n) WHERE elementId(n) = $id SET n.`full ``name``` = $value RETURN count(*) AS changed",
    parameters: { id: "4:a:1", value: "Ada" },
  });
  expect(setPropertyStatement({ kind: "rel", id: "12" }, "since", { type: "Integer", value: "9007199254740993" }, "neo4j-bolt")).toEqual({
    statement: "MATCH ()-[r]->() WHERE id(r) = toInteger($id) SET r.`since` = toInteger($value) RETURN count(*) AS changed",
    parameters: { id: "12", value: "9007199254740993" },
  });
  // A whole Float travels as JSON `2`: `toFloat` keeps it a Float in the database.
  expect(setPropertyStatement({ kind: "node", id: "x" }, "rating", { type: "Float", value: 2 })).toEqual({
    statement: "MATCH (n) WHERE elementId(n) = $id SET n.`rating` = toFloat($value) RETURN count(*) AS changed",
    parameters: { id: "x", value: 2 },
  });
  expect(removePropertyStatement({ kind: "node", id: "x" }, "nick").statement).toBe("MATCH (n) WHERE elementId(n) = $id REMOVE n.`nick` RETURN count(*) AS changed");
  expect(deleteStatement({ kind: "node", id: "x" }).statement).toBe("MATCH (n) WHERE elementId(n) = $id DETACH DELETE n RETURN count(*) AS changed");
  expect(deleteStatement({ kind: "rel", id: "x" }).statement).toBe("MATCH ()-[r]->() WHERE elementId(r) = $id DELETE r RETURN count(*) AS changed");
});

test("the demo graph takes edits: a property set and removed, a node deleted with its relationships", async () => {
  const demo = new DemoSource();
  const find = async () => (await demo.search({ kind: "text", term: "Lattice" }, 5)).nodes.find((n) => valueText(n.properties.name ?? { type: "Null" }) === "Lattice");
  const node = (await find())!;
  await demo.editor.setProperty({ kind: "node", id: node.id }, "stars", { type: "Integer", value: "7" });
  expect((await find())!.properties.stars).toEqual({ type: "Integer", value: "7" });
  await demo.editor.removeProperty({ kind: "node", id: node.id }, "stars");
  expect((await find())!.properties.stars).toBe(undefined);

  const hood = await demo.neighborhood(node.id);
  expect(hood.length).toBeGreaterThan(0);
  const neighbor = (await demo.expand([node.id], { limit: 1 })).nodes.find((n) => n.id !== node.id)!;
  const before = (await demo.neighborhood(neighbor.id)).reduce((n, e) => n + e.count, 0);
  await demo.editor.remove({ kind: "node", id: node.id });
  expect(await find()).toBe(undefined);
  expect((await demo.neighborhood(neighbor.id)).reduce((n, e) => n + e.count, 0)).toBeLessThan(before);
  let error = "";
  await demo.editor.remove({ kind: "node", id: node.id }).catch((e) => (error = e.message));
  expect(error).toBe("It is no longer in the database. Nothing was changed.");
});
