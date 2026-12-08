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
  IPreparedTransaction,
  PaladinVerifier,
  ZetoInstance,
  ZetoFactory,
} from "@lfdecentralizedtrust/paladin-sdk";
import { ethers } from "ethers";
import {
  checkDeploy,
  checkReceipt,
  LONG_POLL_TIMEOUT,
  POLL_INTERVAL,
} from "paladin-example-common";
import { newAtomFactory, AtomFactory } from "./helpers/atom";
import { ContractData } from "./contract-data";
import * as fs from "fs";
import * as path from "path";
import {
  nodeConnections,
  getCachePath,
} from "paladin-example-common";

const logger = console;

// ---------------------------------------------------------------------------
// Privacy scanner: collects every zeto state held by a node's Paladin DB for
// the given contract and returns the serialized JSON, so tests can grep it for
// substrings that must NOT leak to that node.
// ---------------------------------------------------------------------------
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

function assertNotContains(
  nodeLabel: string,
  haystack: string,
  needle: string,
  what: string
): boolean {
  if (haystack.includes(needle)) {
    logger.error(`  PRIVACY FAIL on ${nodeLabel}: found '${needle}' (${what})`);
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Helper: encode a prepared Zeto transferLocked transaction into call data
// suitable for an Atom operation (mirrors examples/swap).
// ---------------------------------------------------------------------------
async function encodeZetoTransfer(
  paladin: PaladinClient,
  preparedTransfer: IPreparedTransaction
): Promise<string> {
  const zetoTransferAbi = await paladin.ptx.getStoredABI(
    preparedTransfer.transaction.abiReference ?? ""
  );
  if (!zetoTransferAbi) {
    throw new Error("Failed to get stored ABI for prepared transaction");
  }
  return new ethers.Interface(zetoTransferAbi.abi).encodeFunctionData(
    "transferLocked",
    [
      preparedTransfer.transaction.data.inputs,
      preparedTransfer.transaction.data.outputs,
      preparedTransfer.transaction.data.proof,
      preparedTransfer.transaction.data.data,
    ]
  );
}

// ---------------------------------------------------------------------------
// Helper: lock Zeto coins and return the locked state id, polling the state
// receipt until the locked state is confirmed (pattern from examples/swap).
// ---------------------------------------------------------------------------
async function lockCoins(
  paladin: PaladinClient,
  zeto: ZetoInstance,
  locker: PaladinVerifier,
  lockerAddress: string,
  amount: number
): Promise<string | undefined> {
  const receipt = await zeto
    .using(paladin)
    .lock(locker, {
      amount,
      delegate: lockerAddress,
    })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(receipt)) return undefined;

  const pollStart = Date.now();
  while (Date.now() - pollStart < LONG_POLL_TIMEOUT) {
    const lockedStates = await paladin.ptx.getStateReceipt(receipt!.id);
    const confirmedLockedState = lockedStates?.confirmed?.find(
      (state) => state.data["locked"]
    );
    if (confirmedLockedState) {
      return confirmedLockedState.id;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL));
  }
  logger.error(
    `Timed out waiting for locked state after ${LONG_POLL_TIMEOUT / 1000}s`
  );
  return undefined;
}

async function main(): Promise<boolean> {
  if (nodeConnections.length < 5) {
    logger.error(
      "The environment config must provide at least 5 nodes for this scenario."
    );
    return false;
  }

  logger.log(
    "Initializing Paladin clients from the environment configuration..."
  );
  const clients = nodeConnections.map(
    (node) => new PaladinClient(node.clientOptions)
  );
  const [paladinBank, paladinProcessor, paladinC1, paladinC2, paladinMerchant] =
    clients;

  const [bank] = paladinBank.getVerifiers(`bank@${nodeConnections[0].id}`);
  const [processor] = paladinProcessor.getVerifiers(
    `processor@${nodeConnections[1].id}`
  );
  const [customer1] = paladinC1.getVerifiers(
    `customer1@${nodeConnections[2].id}`
  );
  const [customer2] = paladinC2.getVerifiers(
    `customer2@${nodeConnections[3].id}`
  );
  const [merchant] = paladinMerchant.getVerifiers(
    `merchant@${nodeConnections[4].id}`
  );

  const ISSUANCE = 1000;
  const FLOAT = 1000;
  const PAYMENT1 = 150;
  const PAYMENT2 = 275;
  const invoice1Data = "0x" + Buffer.from("INV-1001").toString("hex");
  const invoice2Data = "0x" + Buffer.from("INV-1002").toString("hex");
  const paymentRef1 = ethers.hexlify(ethers.randomBytes(32));
  const paymentRef2 = ethers.hexlify(ethers.randomBytes(32));

  // Deploy the atom factory on the base ledger
  logger.log("Creating atom factory...");
  const atomFactory = await newAtomFactory(paladinBank, bank);
  if (!checkDeploy(atomFactory)) return false;

  // Deploy the Zeto cash token (bank is the issuer)
  logger.log("Deploying Zeto_Anon cash token...");
  const zetoFactory = new ZetoFactory(paladinBank, "zeto");
  const zetoCash = await zetoFactory
    .newZeto(bank, {
      tokenName: "Zeto_Anon",
    })
    .waitForDeploy(LONG_POLL_TIMEOUT);
  if (!checkDeploy(zetoCash)) return false;

  // Issuance mints + bank payout float
  logger.log("Minting issuance to customers and float to bank...");
  let receipt = await zetoCash
    .mint(bank, {
      mints: [
        { to: customer1, amount: ISSUANCE, data: "0x" },
        { to: customer2, amount: ISSUANCE, data: "0x" },
        { to: bank, amount: FLOAT, data: "0x" },
      ],
    })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(receipt)) return false;
  await new Promise((resolve) => setTimeout(resolve, 3000));

  const txIds: Record<string, string> = {};

  // --- transaction1: customer1 -> processor 150 ---------------------------
  logger.log(`- Customer1 paying processor ${PAYMENT1} (INV-1001) ...`);
  receipt = await zetoCash
    .using(paladinC1)
    .transfer(customer1, {
      transfers: [{ to: processor, amount: PAYMENT1, data: invoice1Data }],
    })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(receipt)) return false;
  txIds.tx1 = receipt!.id;
  await new Promise((resolve) => setTimeout(resolve, 2000));

  // --- transaction2: customer2 -> processor 275 ---------------------------
  logger.log(`- Customer2 paying processor ${PAYMENT2} (INV-1002) ...`);
  receipt = await zetoCash
    .using(paladinC2)
    .transfer(customer2, {
      transfers: [{ to: processor, amount: PAYMENT2, data: invoice2Data }],
    })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(receipt)) return false;
  txIds.tx2 = receipt!.id;
  await new Promise((resolve) => setTimeout(resolve, 2000));

  const bankAddress = await bank.address();
  const processorAddress = await processor.address();

  // -----------------------------------------------------------------------
  // atomicPayout: one Atom base-ledger tx executes two transferLocked ops.
  //   leg A: processor's locked payment coins  -> bank   (settlement)
  //   leg B: bank's locked float coins         -> merchant (payout)
  // If delegateLegB is false, leg B's lock is deliberately NOT delegated to the
  // Atom so execution reverts - used to demonstrate all-or-nothing behavior.
  // Returns { atom, lockIdA, lockIdB } so the caller can fix and retry.
  // -----------------------------------------------------------------------
  async function atomicPayout(
    amount: number,
    paymentRef: string,
    delegateLegB: boolean
  ) {
    // Lock leg A (processor's received coins)
    const lockIdA = await lockCoins(
      paladinProcessor,
      zetoCash!,
      processor,
      processorAddress!,
      amount
    );
    if (!lockIdA) return undefined;

    // Lock leg B (bank's float)
    const lockIdB = await lockCoins(
      paladinBank,
      zetoCash!,
      bank,
      bankAddress!,
      amount
    );
    if (!lockIdB) return undefined;

    // Prepare leg A: processor -> bank
    const txIDA = await zetoCash!
      .using(paladinProcessor)
      .prepareTransferLocked(processor, {
        lockedInputs: [lockIdA],
        delegate: processor.lookup,
        transfers: [{ to: bank, amount, data: paymentRef }],
      }).id;
    const preparedA = await paladinProcessor.pollForPreparedTransaction(
      txIDA,
      LONG_POLL_TIMEOUT
    );
    if (!preparedA) {
      logger.error("Failed to prepare leg A transfer");
      return undefined;
    }
    const encodedA = await encodeZetoTransfer(paladinProcessor, preparedA);

    // Prepare leg B: bank -> merchant
    const txIDB = await zetoCash!
      .using(paladinBank)
      .prepareTransferLocked(bank, {
        lockedInputs: [lockIdB],
        delegate: bank.lookup,
        transfers: [{ to: merchant, amount, data: paymentRef }],
      }).id;
    const preparedB = await paladinBank.pollForPreparedTransaction(
      txIDB,
      LONG_POLL_TIMEOUT
    );
    if (!preparedB) {
      logger.error("Failed to prepare leg B transfer");
      return undefined;
    }
    const encodedB = await encodeZetoTransfer(paladinBank, preparedB);

    // Create the Atom with both operations
    const atom = await atomFactory!.create(bank, [
      { contractAddress: zetoCash!.address, callData: encodedA },
      { contractAddress: zetoCash!.address, callData: encodedB },
    ]);
    if (!checkDeploy(atom)) return undefined;

    // Delegate leg A's lock to the Atom so it can execute the transfer
    const delegateReceiptA = await zetoCash!
      .using(paladinProcessor)
      .delegateLock(processor, {
        utxos: [lockIdA],
        delegate: atom!.address,
      })
      .waitForReceipt(LONG_POLL_TIMEOUT);
    if (!checkReceipt(delegateReceiptA)) return undefined;

    if (delegateLegB) {
      const delegateReceiptB = await zetoCash!
        .using(paladinBank)
        .delegateLock(bank, {
          utxos: [lockIdB],
          delegate: atom!.address,
        })
        .waitForReceipt(LONG_POLL_TIMEOUT);
      if (!checkReceipt(delegateReceiptB)) return undefined;
    }

    return { atom: atom!, lockIdA, lockIdB };
  }

  // --- payout1 (with deliberate abort first) -------------------------------
  logger.log(
    `- Payout 1: first attempt Atom execution WITHOUT delegating leg B lock (expect revert) ...`
  );
  const payout1 = await atomicPayout(PAYMENT1, paymentRef1, false);
  if (!payout1) return false;

  try {
    receipt = await payout1.atom.using(paladinBank).execute(bank);
  } catch (err) {
    // ptx_sendTransaction simulates the public tx at send time, so the expected
    // revert (leg B lock not delegated) arrives as a thrown JSON-RPC error
    // rather than a failed receipt.
    if (err instanceof Error && err.message.includes("reverted")) {
      receipt = {
        success: false,
        failureMessage: err.message,
      } as typeof receipt;
    } else {
      throw err;
    }
  }
  if (receipt === undefined) {
    logger.error("Abort-demo execute timed out - cannot confirm atomicity");
    return false;
  }
  if (receipt.success && receipt.failureMessage === undefined) {
    logger.error(
      "Atom execute unexpectedly succeeded - leg B should have reverted"
    );
    return false;
  }
  logger.log(
    "  Atom reverted as expected: neither leg settled (all-or-nothing)"
  );

  // Assert nothing moved: merchant still has no coins, processor's coins still locked
  let merchantBalance = await zetoCash
    .using(paladinMerchant)
    .balanceOf(merchant, { account: merchant.lookup });
  if (merchantBalance.totalBalance !== "0") {
    logger.error(
      `Atomicity check failed: merchant balance is ${merchantBalance.totalBalance} after reverted Atom`
    );
    return false;
  }
  let processorBalance = await zetoCash
    .using(paladinProcessor)
    .balanceOf(processor, { account: processor.lookup });
  logger.log(
    `  Merchant balance after abort: ${merchantBalance.totalBalance}; processor balance: ${processorBalance.totalBalance} (includes locked ${PAYMENT1})`
  );

  // Fix the payout: delegate leg B's lock, retry the same Atom
  logger.log("- Payout 1: delegating leg B lock and retrying Atom ...");
  receipt = await zetoCash
    .using(paladinBank)
    .delegateLock(bank, {
      utxos: [payout1.lockIdB],
      delegate: payout1.atom.address,
    })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(receipt)) return false;

  receipt = await payout1.atom.using(paladinBank).execute(bank);
  if (!checkReceipt(receipt)) return false;
  txIds.payout1 = receipt!.id;
  logger.log("  Payout 1 settled atomically");

  // --- payout2 (clean path) -------------------------------------------------
  logger.log(`- Payout 2: atomic payout of ${PAYMENT2} ...`);
  const payout2 = await atomicPayout(PAYMENT2, paymentRef2, true);
  if (!payout2) return false;
  receipt = await payout2.atom.using(paladinBank).execute(bank);
  if (!checkReceipt(receipt)) return false;
  txIds.payout2 = receipt!.id;
  logger.log("  Payout 2 settled atomically");

  // Wait for balances to settle
  await new Promise((resolve) => setTimeout(resolve, 3000));

  // --- balance checks -------------------------------------------------------
  merchantBalance = await zetoCash
    .using(paladinMerchant)
    .balanceOf(merchant, { account: merchant.lookup });
  const expectedMerchant = (PAYMENT1 + PAYMENT2).toString();
  if (merchantBalance.totalBalance !== expectedMerchant) {
    logger.error(
      `Merchant balance ${merchantBalance.totalBalance} != expected ${expectedMerchant}`
    );
    return false;
  }
  processorBalance = await zetoCash
    .using(paladinProcessor)
    .balanceOf(processor, { account: processor.lookup });
  const customer1Balance = await zetoCash
    .using(paladinC1)
    .balanceOf(customer1, { account: customer1.lookup });
  const customer2Balance = await zetoCash
    .using(paladinC2)
    .balanceOf(customer2, { account: customer2.lookup });
  const bankBalance = await zetoCash
    .using(paladinBank)
    .balanceOf(bank, { account: bank.lookup });

  logger.log(`merchant:  ${merchantBalance.totalBalance} (expect ${expectedMerchant})`);
  logger.log(`processor: ${processorBalance.totalBalance} (expect 0)`);
  logger.log(`customer1: ${customer1Balance.totalBalance} (expect ${ISSUANCE - PAYMENT1})`);
  logger.log(`customer2: ${customer2Balance.totalBalance} (expect ${ISSUANCE - PAYMENT2})`);
  logger.log(`bank:      ${bankBalance.totalBalance}`);

  // --- privacy assertions ---------------------------------------------------
  logger.log("\nRunning privacy assertions...");

  const customer1Addr = await customer1.address();
  const customer2Addr = await customer2.address();
  const forbiddenCustomerMarkers = [
    customer1.lookup,
    customer2.lookup,
    customer1Addr!,
    customer2Addr!,
    "INV-100",
    Buffer.from("INV-100").toString("hex"),
  ];
  const forbiddenProcessorMarkers = [processor.lookup, processorAddress!];

  // bank5 (merchant): must not see customers, processor, or invoice data
  const bank5Json = await collectZetoStatesJson(
    paladinMerchant,
    zetoCash.address
  );
  let privacyOk = true;
  for (const marker of forbiddenCustomerMarkers.concat(
    forbiddenProcessorMarkers
  )) {
    privacyOk =
      assertNotContains(
        nodeConnections[4].id,
        bank5Json,
        marker,
        "merchant must not see payer/processor"
      ) && privacyOk;
  }
  for (const txId of [txIds.tx1, txIds.tx2]) {
    const tx = await paladinMerchant.ptx.getTransaction(txId);
    if (tx != null) {
      logger.error(`  PRIVACY FAIL on bank5: customer tx ${txId} is visible`);
      privacyOk = false;
    }
  }

  // bank4 (customer2): must not see transaction1; bank3 (customer1): not tx2
  const bank4Json = await collectZetoStatesJson(paladinC2, zetoCash.address);
  if (
    !assertNotContains(
      nodeConnections[3].id,
      bank4Json,
      "INV-1001",
      "customer2 must not see transaction1"
    ) ||
    (await paladinC2.ptx.getTransaction(txIds.tx1)) != null
  ) {
    logger.error("  PRIVACY FAIL on bank4: transaction1 material visible");
    privacyOk = false;
  }
  const bank3Json = await collectZetoStatesJson(paladinC1, zetoCash.address);
  if (
    !assertNotContains(
      nodeConnections[2].id,
      bank3Json,
      "INV-1002",
      "customer1 must not see transaction2"
    ) ||
    (await paladinC1.ptx.getTransaction(txIds.tx2)) != null
  ) {
    logger.error("  PRIVACY FAIL on bank3: transaction2 material visible");
    privacyOk = false;
  }

  // bank (issuer): sees mints and its own atom legs, but NOT tx1/tx2
  for (const txId of [txIds.tx1, txIds.tx2]) {
    const tx = await paladinBank.ptx.getTransaction(txId);
    if (tx != null) {
      logger.error(
        `  PRIVACY FAIL on bank: customer payment tx ${txId} visible to issuer`
      );
      privacyOk = false;
    }
  }

  // bank2 (processor): positive control - must see both payments
  const bank2Json = await collectZetoStatesJson(
    paladinProcessor,
    zetoCash.address
  );
  for (const inv of ["INV-1001", "INV-1002"]) {
    if (
      !bank2Json.includes(inv) &&
      !bank2Json.includes(Buffer.from(inv).toString("hex"))
    ) {
      logger.error(
        `  SCANNER FAIL on bank2: expected to find ${inv} (positive control)`
      );
      privacyOk = false;
    }
  }

  if (!privacyOk) return false;
  logger.log("All privacy assertions passed.");

  // --- save contract data ---------------------------------------------------
  const contractData: ContractData = {
    zetoCashAddress: zetoCash.address,
    atomFactoryAddress: atomFactory!.address,
    atomAddresses: [payout1.atom.address, payout2.atom.address],
    tokenName: "Zeto_Anon",
    amounts: {
      issuance: ISSUANCE,
      float: FLOAT,
      payment1: PAYMENT1,
      payment2: PAYMENT2,
    },
    txIds,
    paymentRefs: [paymentRef1, paymentRef2],
    identities: {
      bank: bank.lookup,
      processor: processor.lookup,
      customer1: customer1.lookup,
      customer2: customer2.lookup,
      merchant: merchant.lookup,
    },
    addresses: {
      bank: bankAddress!,
      processor: processorAddress!,
      customer1: customer1Addr!,
      customer2: customer2Addr!,
    },
    finalBalances: {
      merchant: merchantBalance.totalBalance,
      processor: processorBalance.totalBalance,
      customer1: customer1Balance.totalBalance,
      customer2: customer2Balance.totalBalance,
      bank: bankBalance.totalBalance,
    },
    timestamp: new Date().toISOString(),
  };

  const dataDir = getCachePath();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const dataFile = path.join(dataDir, `contract-data-${timestamp}.json`);
  fs.writeFileSync(dataFile, JSON.stringify(contractData, null, 2));
  logger.log(`Contract data saved to ${dataFile}`);

  return true;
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
