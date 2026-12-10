import { readFile } from 'node:fs/promises';
import { goalUuidToHex } from '../protocol/index.mjs';
import { aggregateFixture, fetchPublicGoal } from './index.mjs';

try {
  const [command, value, ...extra] = process.argv.slice(2);
  if (!value || extra.length || !['fixture', 'inspect'].includes(command)) {
    throw new Error('Usage: node judging/aggregate/cli.mjs fixture <fixture.json|-> | inspect <goal-uuid>');
  }
  let output;
  if (command === 'fixture') {
    let json;
    if (value === '-') {
      process.stdin.setEncoding('utf8');
      json = '';
      for await (const chunk of process.stdin) json += chunk;
    } else {
      json = await readFile(value, 'utf8');
    }
    output = aggregateFixture(JSON.parse(json));
  } else {
    const evidence = await fetchPublicGoal(goalUuidToHex(value));
    output = { evidenceMode: 'public-metadata-only', salesEnabled: false, ...evidence };
  }
  process.stdout.write(JSON.stringify(output) + '\n');
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
