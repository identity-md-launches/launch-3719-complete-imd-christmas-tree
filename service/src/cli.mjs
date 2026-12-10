import { writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createChain } from './chain.mjs';
import { goalEnvelope } from './envelope.mjs';
import { createImd } from './imd.mjs';
import { createJudging } from './judging.mjs';
import { setupProposals } from './owner.mjs';
import { readiness } from './readiness.mjs';
import { createRpc } from './rpc.mjs';
import { createApi } from './server.mjs';
import { openStore } from './store.mjs';
import { json, loadConfig } from './util.mjs';

const [command, out] = process.argv.slice(2);
const config = loadConfig();
const rpc = createRpc(config.rpcUrls, { agreement: Math.min(config.rpcAgreement, config.rpcUrls.length) });
const chain = createChain(config, rpc);
const imd = createImd(config.apiOrigin);
const print = value => { const text = json(JSON.parse(json(value))); const pretty = JSON.stringify(JSON.parse(text), null, 2) + '\n'; if (out) writeFileSync(out, pretty); else process.stdout.write(pretty); };

const commands = {
  readiness: async () => print(await readiness({ config, chain, imd })),
  // Encoded against the attester observed today. The owner reviews; nothing is sent.
  proposals: async () => {
    const r = await readiness({ config, chain, imd });
    const proposals = setupProposals(config, config.observedAttester);
    const [terms] = proposals.transactions;
    const call = tx => rpc.request('eth_call', [{ from: tx.from, to: tx.to, data: tx.data }, 'latest']).then(() => 'succeeds', e => `reverts: ${e.message}`);
    print({ warning: 'DO NOT SEND while any readiness gate is open. Review only.', ready: r.ready, openGates: r.gates.filter(g => g.status !== 'verified').map(g => g.id),
      block: r.block, simulation: { setJudgingTerms: await call(terms), openSalesBeforeTerms: await call(proposals.transactions[1]) }, ...proposals });
  },
  tasks: async () => print(goalEnvelope(randomUUID(), `${config.publicOrigin ?? config.siteOrigins[0]}/v1/projections/${'00'.repeat(31)}01.json`, '0x' + '00'.repeat(31) + '01')),
  serve: async () => {
    if (!process.env.IMD_TREE_DB) throw new Error('Set IMD_TREE_DB to a file on a persistent disk');
    const store = openStore(process.env.IMD_TREE_DB);
    if (!store.verifyJournal()) throw new Error('The journal hash chain is broken. Restore a backup before serving.');
    const judging = createJudging({ config, chain, imd, store });
    const server = createApi({ config, chain, judging, store, readiness: () => readiness({ config, chain, imd }), logger: e => console.error(new Date().toISOString(), e.message) });
    const recover = () => judging.recover().then(list => { for (const r of list) console.log(new Date().toISOString(), 'recover', json(r)); });
    await recover();
    const timer = setInterval(recover, 30_000);
    server.listen(Number(process.env.PORT ?? 8787), process.env.HOST ?? '127.0.0.1', () => console.log(`Judging service on ${JSON.stringify(server.address())}; paid actions ${config.paidActionsEnabled ? 'ENABLED' : 'off'}`));
    const stop = () => { clearInterval(timer); server.close(() => { store.close(); process.exit(0); }); };
    process.on('SIGTERM', stop); process.on('SIGINT', stop);
  },
};
if (!commands[command]) { console.error(`Usage: node src/cli.mjs ${Object.keys(commands).join('|')} [output.json]`); process.exit(1); }
await commands[command]();
