/*
 * Copyright © 2025 Kaleido, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under the License is distributed on
 * an "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the License for the
 * specific language governing permissions and limitations under the License.
 */
import PaladinClient from "@lfdecentralizedtrust/paladin-sdk";
import { ContractData } from "./contract-data";
import * as fs from "fs";
import * as path from "path";
import { nodeConnections, getCachePath } from "paladin-example-common";

const logger = console;

// Collect every zeto state held by a node's Paladin DB for the contract.
async function collectZetoStates(
  paladin: PaladinClient,
  contractAddress: string
): Promise<any[]> {
  const schemas = await paladin.pstate.listSchemas("zeto");
  const all: any[] = [];
  for (const schema of schemas) {
    const states = await paladin.pstate.queryContractStates(
      "zeto",
      contractAddress,
      schema.id,
      { limit: 10000, sort: [] },
      "all"
    );
    all.push(...states);
  }
  return all;
}

// Serialized form so tests can grep for substrings that must NOT leak.
async function collectZetoStatesJson(
  paladin: PaladinClient,
  contractAddress: string
): Promise<string> {
  return JSON.stringify(await collectZetoStates(paladin, contractAddress));
}

async function main(): Promise<boolean> {
  // Outsider check needs a non-participant node: bank3 (index 2).
  if (nodeConnections.length < 3) {
    logger.error(
      "The environment config must provide at least 3 nodes for the verify scenario."
    );
    return false;
  }

  const dataDir = getCachePath();
  // Pick the newest contract-data file (ISO timestamps sort lexicographically)
  const dataFiles = fs
    .readdirSync(dataDir)
    .filter((f) => f.startsWith("contract-data-") && f.endsWith(".json"))
    .sort();
  const dataFile =
    dataFiles.length > 0
      ? path.join(dataDir, dataFiles[dataFiles.length - 1])
      : null;
  if (!dataFile) {
    logger.error(
      `No contract-data file found in ${dataDir} - run the example first`
    );
    return false;
  }
  const contractData: ContractData = JSON.parse(
    fs.readFileSync(dataFile, "utf8")
  );
  logger.log(`Loaded contract data from ${dataFile}`);

  const clients = nodeConnections.map(
    (node) => new PaladinClient(node.clientOptions)
  );
  const [paladin1, paladin2, paladin3] = clients; // bank, bank2, bank3

  const zetoAddress = contractData.zetoAddress;
  const { txIds, identities, addresses, amounts } = contractData;

  let ok = true;
  const check = (cond: boolean, msg: string) => {
    if (!cond) {
      logger.error(`  PRIVACY FAIL: ${msg}`);
      ok = false;
    }
  };

  // --- bank3 (outsider): must see NOTHING of the private leg ----------------
  logger.log("Checking bank3 (outsider blindness)...");
  for (const txId of [txIds.deposit, txIds.transfer, txIds.withdraw]) {
    // B-10: compare against null OR undefined - the API returns JSON null, not 404
    check(
      (await paladin3.ptx.getTransaction(txId)) == null,
      `bank3 can read private tx ${txId}`
    );
  }
  const bank3Json = await collectZetoStatesJson(paladin3, zetoAddress);
  for (const marker of [
    identities.user1,
    identities.user2,
    addresses.user1,
    addresses.user2,
  ]) {
    check(
      !bank3Json.includes(marker),
      `bank3 sees '${marker}' in zeto states (outsider must not see parties)`
    );
  }

  // --- bank3 (outsider): MUST see the public send ON-CHAIN -------------------
  // ptx_getTransaction is node-local: plain public tx records are NOT
  // replicated to uninvolved nodes (submissions only go originator<->dispatcher).
  // "Public" means visible on the shared base ledger - verify bank3's block
  // indexer saw it via bidx_getTransactionByHash instead.
  logger.log("Checking bank3 (public tx visible on-chain to everyone)...");
  const sendReceipt = await paladin1.ptx.getTransactionReceipt(txIds.publicSend);
  const sendHash = sendReceipt?.transactionHash;
  check(
    !!sendHash,
    `no base-ledger hash for public tx ${txIds.publicSend} on originator`
  );
  if (sendHash) {
    // bidx_* is bank3's OWN block indexer - a non-null result proves bank3 saw
    // the tx on the shared base ledger (eth_* methods are not routed on the
    // Paladin JSON-RPC endpoint).
    const bidxRes = await paladin3.getHttpInstance().post("/", {
      jsonrpc: "2.0",
      id: 1,
      method: "bidx_getTransactionByHash",
      params: [sendHash],
    });
    const indexedTx = bidxRes.data?.result;
    check(
      indexedTx != null,
      `bank3's block indexer did not index public tx ${sendHash} on the base ledger`
    );
    check(
      indexedTx == null || indexedTx.result === "success",
      `public tx ${sendHash} on base ledger did not succeed (result=${indexedTx?.result})`
    );
  }

  // --- bank2 (recipient): positive control ----------------------------------
  // bank2 is a PASSIVE recipient (Zeto_Anon needs no endorsement): it receives
  // the output coin states via state distribution, but no transactions row -
  // so ptx_getTransaction legitimately returns null here. The positive control
  // is a coin on bank2 confirmed by the transfer tx, owned by user2's key.
  logger.log("Checking bank2 (positive control - recipient sees its state)...");
  const bank2States = await collectZetoStates(paladin2, zetoAddress);
  const user2Coin = bank2States.find(
    (s) => s.confirmed?.transaction === txIds.transfer
  );
  check(
    user2Coin != null,
    `bank2 does not show a coin confirmed by transfer tx ${txIds.transfer} - state distribution to recipient failed`
  );
  check(
    user2Coin == null ||
      user2Coin.data?.amount === `${amounts.transfer}`,
    `bank2's received coin has unexpected amount`
  );

  // --- sanity: amounts -------------------------------------------------------
  logger.log(`Amounts: deposit=${amounts.deposit} transfer=${amounts.transfer} withdraw=${amounts.withdraw} publicSend=${amounts.publicSend} -> user3 ${contractData.user3Address}`);

  if (ok) {
    logger.log("All privacy assertions passed.");
  }
  return ok;
}

export { main };

if (require.main === module) {
  main()
    .then((success) => {
      process.exit(success ? 0 : 1);
    })
    .catch((error: unknown) => {
      logger.error("verify-privacy crashed:", error);
      process.exit(1);
    });
}
