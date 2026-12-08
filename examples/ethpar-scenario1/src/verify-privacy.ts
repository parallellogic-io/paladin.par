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
import PaladinClient, {
  ZetoInstance,
} from "@lfdecentralizedtrust/paladin-sdk";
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
  if (nodeConnections.length < 5) {
    logger.error(
      "The environment config must provide at least 5 nodes for this scenario."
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
    dataFiles.length > 0 ? path.join(dataDir, dataFiles[dataFiles.length - 1]) : null;
  if (!dataFile) {
    logger.error(`No contract-data file found in ${dataDir} - run the example first`);
    return false;
  }
  const contractData: ContractData = JSON.parse(
    fs.readFileSync(dataFile, "utf8")
  );
  logger.log(`Loaded contract data from ${dataFile}`);

  const clients = nodeConnections.map(
    (node) => new PaladinClient(node.clientOptions)
  );
  const [paladinBank, paladinProcessor, paladinC1, paladinC2, paladinMerchant] =
    clients;

  const zetoAddress = contractData.zetoCashAddress;
  const { txIds, identities, addresses, amounts } = contractData;

  const invoice1Hex = Buffer.from("INV-1001").toString("hex");
  const invoice2Hex = Buffer.from("INV-1002").toString("hex");

  let ok = true;
  const check = (cond: boolean, msg: string) => {
    if (!cond) {
      logger.error(`  PRIVACY FAIL: ${msg}`);
      ok = false;
    }
  };

  // --- bank5 (merchant) -----------------------------------------------------
  logger.log("Checking bank5 (merchant)...");
  const bank5Json = await collectZetoStatesJson(paladinMerchant, zetoAddress);
  for (const marker of [
    identities.customer1,
    identities.customer2,
    addresses.customer1,
    addresses.customer2,
    identities.processor,
    addresses.processor,
    "INV-100",
    Buffer.from("INV-100").toString("hex"),
  ]) {
    check(
      !bank5Json.includes(marker),
      `bank5 sees '${marker}' (merchant must not see payer/processor)`
    );
  }
  for (const txId of [txIds.tx1, txIds.tx2]) {
    check(
      (await paladinMerchant.ptx.getTransaction(txId)) == null,
      `bank5 can read customer tx ${txId}`
    );
  }

  // --- bank3 / bank4 (customer isolation) ------------------------------------
  logger.log("Checking customer isolation (bank3 vs bank4)...");
  const bank3Json = await collectZetoStatesJson(paladinC1, zetoAddress);
  check(
    !bank3Json.includes("INV-1002") && !bank3Json.includes(invoice2Hex),
    "bank3 sees transaction2 invoice data"
  );
  check(
    (await paladinC1.ptx.getTransaction(txIds.tx2)) == null,
    "bank3 can read transaction2"
  );
  const bank4Json = await collectZetoStatesJson(paladinC2, zetoAddress);
  check(
    !bank4Json.includes("INV-1001") && !bank4Json.includes(invoice1Hex),
    "bank4 sees transaction1 invoice data"
  );
  check(
    (await paladinC2.ptx.getTransaction(txIds.tx1)) == null,
    "bank4 can read transaction1"
  );

  // --- bank (issuer blindness to customer payments) ---------------------------
  logger.log("Checking bank (issuer blindness)...");
  for (const txId of [txIds.tx1, txIds.tx2]) {
    check(
      (await paladinBank.ptx.getTransaction(txId)) == null,
      `bank can read customer payment tx ${txId}`
    );
  }

  // --- bank2 (processor positive control) -------------------------------------
  logger.log("Checking bank2 (positive control)...");
  const bank2Json = await collectZetoStatesJson(paladinProcessor, zetoAddress);
  for (const inv of ["INV-1001", "INV-1002"]) {
    const hex = Buffer.from(inv).toString("hex");
    if (!bank2Json.includes(inv) && !bank2Json.includes(hex)) {
      logger.error(
        `  SCANNER FAIL: bank2 does not show ${inv} - scanner is not working`
      );
      ok = false;
    }
  }

  // --- merchant balance -------------------------------------------------------
  logger.log("Checking merchant balance...");
  const [merchant] = paladinMerchant.getVerifiers(
    identities.merchant
  );
  const zetoCash = new ZetoInstance(paladinBank, zetoAddress);
  const merchantBalance = await zetoCash
    .using(paladinMerchant)
    .balanceOf(merchant, { account: merchant.lookup });
  const expectedMerchant = (
    amounts.payment1 + amounts.payment2
  ).toString();
  check(
    merchantBalance.totalBalance === expectedMerchant,
    `merchant balance ${merchantBalance.totalBalance} != ${expectedMerchant}`
  );

  if (ok) {
    logger.log("\nAll privacy assertions passed.");
  }
  return ok;
}

if (require.main === module) {
  main()
    .then((success: boolean) => {
      process.exit(success ? 0 : 1);
    })
    .catch((err) => {
      console.error("Exiting with uncaught error");
      console.error(err);
      process.exit(1);
    });
}
