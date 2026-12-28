import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { tableCsv } from "./notebook";
import { createSavedQueries, readSavedQueries } from "./savedQueries";
import { coverage, summarizeProperties } from "./schemaProperties";

test("saved queries are kept per database, by name, and a name saved again replaces its query", async () => {
  const q = createSavedQueries();
  await q.load("sq-movies");
  expect(q.save("  ", "MATCH (n) RETURN n")).toBe("Give the query a name.");
  expect(q.save("All", "  ")).toBe("There is no query to save.");
  expect(q.save("People", "Person")).toBe(null);
  expect(q.save("actors 10", "MATCH (a:Actor) RETURN a LIMIT 10")).toBe(null);
  expect(q.save("Actors 2", "MATCH (a:Actor) RETURN a LIMIT 2")).toBe(null);
  expect(q.save("people", "MATCH (p:Person) RETURN p")).toBe(null);
  expect(q.list().map((x) => [x.name, x.text])).toEqual([
    ["Actors 2", "MATCH (a:Actor) RETURN a LIMIT 2"],
    ["actors 10", "MATCH (a:Actor) RETURN a LIMIT 10"],
    ["people", "MATCH (p:Person) RETURN p"],
  ]);

  await q.load("sq-books");
  expect(q.list()).toEqual([]);
  q.save("Books", "Book");
  await q.load("sq-movies");
  expect(q.list().map((x) => x.name)).toEqual(["Actors 2", "actors 10", "people"]);
  q.remove(q.named("PEOPLE")!.id);
  expect(readSavedQueries(await Storage.getItem("saved-queries:sq-movies")).map((x) => x.name)).toEqual(["Actors 2", "actors 10"]);
  expect(readSavedQueries(await Storage.getItem("saved-queries:sq-books")).map((x) => x.name)).toEqual(["Books"]);
});

test("damaged saved queries are left out", () => {
  expect(readSavedQueries("not json")).toEqual([]);
  expect(readSavedQueries(JSON.stringify({ name: "x" }))).toEqual([]);
  expect(readSavedQueries(JSON.stringify([{ name: "A", text: "Person", savedAt: 5 }, { name: "", text: "x" }, { name: "B" }, 3, null]))).toEqual([
    { name: "A", text: "Person", savedAt: 5 },
  ]);
});

test("a sample's properties list their value types and how many elements have them", () => {
  const s = summarizeProperties([
    { properties: { name: { type: "String", value: "Ada" }, born: { type: "Integer", value: "1815" } } },
    { properties: { name: { type: "String", value: "Alan" }, born: { type: "Text", kind: "Date", value: "1912-06-23" }, nick: { type: "Null" } } },
    { properties: { name: { type: "String", value: "Grace" }, born: { type: "Integer", value: "1906" }, tags: { type: "List", value: [] } } },
  ]);
  expect(s).toEqual({
    sampled: 3,
    properties: [
      { key: "born", seen: 3, kinds: ["Integer", "Date"] },
      { key: "name", seen: 3, kinds: ["String"] },
      { key: "tags", seen: 1, kinds: ["List"] },
    ],
  });
  expect(coverage(s.properties[0], 3)).toBe("all 3");
  expect(coverage(s.properties[2], 3)).toBe("1 of 3");
});

test("a result's rows go to CSV with quoted fields and empty nulls", () => {
  const csv = tableCsv({
    columns: ["name", "note", "n"],
    rows: [
      [{ type: "String", value: 'Ada "the first"' }, { type: "Null" }, { type: "Integer", value: "9007199254740993" }],
      [{ type: "String", value: "a,b" }, { type: "String", value: "two\nlines" }],
    ],
  });
  expect(csv).toBe('name,note,n\r\n"Ada ""the first""",,9007199254740993\r\n"a,b","two\nlines",\r\n');
});
