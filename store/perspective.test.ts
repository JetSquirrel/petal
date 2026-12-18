import { Storage } from "nsh";
import { expect, test } from "nsh/test";
import { createPerspective } from "./perspective";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** The categories kept for a database. */
const kept = async (source: string) => Object.keys(JSON.parse((await Storage.getItem(`perspective:${source}`)) ?? "{}").categories ?? {});

test("a change made just before switching databases is kept, under its own database", async () => {
  const p = createPerspective();
  await p.load("a-movies");
  p.register(["Movie"]);
  await p.load("a-books");
  p.register(["Book"]);
  await wait(400);
  expect(await kept("a-movies")).toEqual(["Movie"]);
  expect(await kept("a-books")).toEqual(["Book"]);
});

test("switching back at once does not save one database's styles as the other's", async () => {
  const p = createPerspective();
  await p.load("b-movies");
  p.register(["Movie"]);
  await wait(400);
  await p.load("b-books");
  p.register(["Book"]);
  await p.load("b-movies");
  p.register(["Movie"]);
  await wait(400);
  expect(await kept("b-movies")).toEqual(["Movie"]);
  expect(await kept("b-books")).toEqual(["Book"]);
});

test("of two loads at once, the last one's styles show", async () => {
  const p = createPerspective();
  await p.load("c-movies");
  p.register(["Movie"]);
  await Promise.all([p.load("c-books"), p.load("c-movies")]);
  expect(Object.keys(p.state().categories)).toEqual(["Movie"]);
});
