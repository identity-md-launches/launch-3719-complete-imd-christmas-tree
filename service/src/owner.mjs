// Unsigned owner transaction proposals, encoded from the verified ABI. Nothing here signs or sends.
import { encodeFunctionData } from 'viem';
import { frozenRulesHash, frozenTerms, goalUuidToHex, TEMPLATE_HASH } from '../../judging/protocol/index.mjs';
import { ABI } from './chain.mjs';

const tx = (config, functionName, args, note) => ({ status: 'proposal, not sent', chainId: config.chainId, from: config.owner, to: config.contract, value: '0x0', functionName,
  data: encodeFunctionData({ abi: ABI, functionName, args }), note });

export const startProposal = config => tx(config, 'startAttempt', [], 'Reserves one judging attempt. The Goal must be bound within one hour. Owner signature required.');
export const bindProposal = (config, jobId) => tx(config, 'bindGoal', [goalUuidToHex(jobId)], 'Binds the admitted 50-judge Goal. A wrong Goal holds the gifts until a signed failure. Owner signature required.');

export function setupProposals(config, signer) {
  const t = frozenTerms(signer);
  return {
    signer: t.signer, rulesHash: frozenRulesHash(signer), templateHash: TEMPLATE_HASH,
    transactions: [
      { step: 1, ...tx(config, 'setJudgingTerms', [t.signer, t.panel, t.quorum, t.agreed, t.question, t.entries], 'Can be repeated until sales open; frozen for good by openSales().') },
      { step: 2, ...tx(config, 'openSales', [], 'IRREVERSIBLE: opens real-ETH sales and freezes the terms. Do not send while any readiness gate is open.') },
    ],
  };
}
