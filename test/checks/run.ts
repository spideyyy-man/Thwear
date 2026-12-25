/** Runs every test/checks/*.check.ts file. Each one exports `default async (check) => {...}`. */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export type Check = (name: string, fn: () => Promise<void> | void) => Promise<void>;

let passed = 0;
const check: Check = async (name, fn) => {
  try {
    await fn();
  } catch (e) {
    console.error('FAIL: ' + name);
    throw e;
  }
  passed++;
  console.log('  ok - ' + name);
};

async function main() {
  // `npm test` runs all; `npx tsx ... test/checks/run.ts plan` runs one.
  const only = process.argv[2];
  for (const file of readdirSync(__dirname).filter((f) => f.endsWith('.check.ts') && (!only || f.startsWith(only)))) {
    const loaded = await import(pathToFileURL(path.join(__dirname, file)).href);
    // tsx loads these as CommonJS, which nests the default export.
    await (loaded.default.default ?? loaded.default)(check);
  }
  console.log(`\nAREA CHECKS PASSED: ${passed}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
