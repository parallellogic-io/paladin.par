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

// Collect every zeto state held by a node's Paladin DB for the contract,
// serialized so tests can grep for substrings that must NOT leak.
async function collectZetoStatesJson(
  paladin: PaladinClient,
  contractAddress: string
): Promise<string> {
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
  return JSON.stringify(all);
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

  // --- bank3 (outsider): MUST see the public send ----------------------------
  logger.log("Checking bank3 (public tx visible to everyone)...");
  check(
    (await paladin3.ptx.getTransaction(txIds.publicSend)) != null,
    `bank3 cannot read public tx ${txIds.publicSend} - expected: public txs index on all nodes`
  );

  // --- bank2 (recipient): positive control ----------------------------------
  logger.log("Checking bank2 (positive control - recipient sees its state)...");
  const bank2Json = await collectZetoStatesJson(paladin2, zetoAddress);
  if (!bank2Json.includes(identities.user2)) {
    logger.error(
      `  SCANNER FAIL: bank2 does not show ${identities.user2} - scanner is not working`
    );
    ok = false;
  }
  check(
    (await paladin2.ptx.getTransaction(txIds.transfer)) != null,
    "bank2 cannot read its own private transfer tx"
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
