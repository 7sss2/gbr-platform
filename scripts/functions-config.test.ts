// `supabase functions deploy` needs a block per function: without its import map a function deploys without the
// shared aliases and fails at start. The CLI has no offline dry run, so the config is checked here.
import { assertEquals } from "@std/assert";

const ROOT = new URL("../supabase/", import.meta.url);
const NOT_FUNCTIONS = new Set(["_shared", "tests"]);

function functionFolders(): string[] {
  return [...Deno.readDirSync(new URL("functions", ROOT))]
    .filter((e) => e.isDirectory && !NOT_FUNCTIONS.has(e.name))
    .map((e) => e.name)
    .sort();
}

/** The body of each [functions.x] block, up to the next table header. */
function configBlocks(toml: string): Map<string, string> {
  const blocks = new Map<string, string>();
  for (const m of toml.matchAll(/^\[functions\.([\w-]+)\]\n((?:(?!\[).*\n?)*)/gm)) blocks.set(m[1], m[2]);
  return blocks;
}

Deno.test("every function folder has a config block with the import map", () => {
  const blocks = configBlocks(Deno.readTextFileSync(new URL("config.toml", ROOT)));
  const problems = functionFolders().filter((name) => !/^import_map = "\.\/functions\/deno\.json"$/m.test(blocks.get(name) ?? ""));
  assertEquals(problems, []);
});

Deno.test("every config block names a function that exists", () => {
  const folders = new Set(functionFolders());
  const blocks = configBlocks(Deno.readTextFileSync(new URL("config.toml", ROOT)));
  assertEquals([...blocks.keys()].filter((name) => !folders.has(name)), []);
});
