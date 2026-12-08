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
  PaladinVerifier,
  TransactionType,
  ZetoFactory,
} from "@lfdecentralizedtrust/paladin-sdk";
import {
  checkDeploy,
  checkReceipt,
  LONG_POLL_TIMEOUT,
} from "paladin-example-common";
import erc20Abi from "./zeto-abis/StableCoin.json";
import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { ContractData } from "./contract-data";
import { nodeConnections, getCachePath } from "paladin-example-common";

const logger = console;

// ---------------------------------------------------------------------------
// Public ERC-20 helpers (all sign as the caller's identity -> needs funding)
// ---------------------------------------------------------------------------

async function deployERC20(
  paladin: PaladinClient,
  issuer: PaladinVerifier
): Promise<string | undefined> {
  const txId = await paladin.ptx.sendTransaction({
    type: TransactionType.PUBLIC,
    from: issuer.lookup,
    data: {
      name_: "Ethpar Token",
      symbol_: "EPAR",
      decimals_: 18,
      initialOwner: await issuer.address(),
      initialSupply: 0,
    },
    function: "",
    abi: erc20Abi.abi,
    bytecode: erc20Abi.bytecode,
  });
  const result = await paladin.pollForReceipt(txId, LONG_POLL_TIMEOUT);
  if (!checkReceipt(result)) {
    throw new Error("Failed to deploy ERC20 token");
  }
  return result.contractAddress;
}

async function mintERC20(
  paladin: PaladinClient,
  issuer: PaladinVerifier,
  recipient: PaladinVerifier,
  erc20Address: string,
  amount: number
): Promise<string> {
  const txId = await paladin.ptx.sendTransaction({
    type: TransactionType.PUBLIC,
    from: issuer.lookup,
    to: erc20Address,
    data: {
      amount: amount,
      to: await recipient.address(),
    },
    function: "mint",
    abi: erc20Abi.abi,
  });
  const result = await paladin.pollForReceipt(txId, LONG_POLL_TIMEOUT);
  if (!checkReceipt(result)) {
    throw new Error("Failed to mint ERC20 tokens");
  }
  return result.id;
}

async function approveERC20(
  paladin: PaladinClient,
  from: PaladinVerifier,
  spender: string,
  erc20Address: string,
  amount: number
): Promise<string> {
  const txId = await paladin.ptx.sendTransaction({
    type: TransactionType.PUBLIC,
    abi: erc20Abi.abi,
    function: "approve",
    to: erc20Address,
    from: from.lookup,
    data: { value: amount, spender },
  });
  const result = await paladin.pollForReceipt(txId, LONG_POLL_TIMEOUT);
  if (!checkReceipt(result)) {
    throw new Error("Failed to approve ERC20 transfer");
  }
  return result.id;
}

async function getERC20Balance(
  paladin: PaladinClient,
  caller: PaladinVerifier,
  erc20Address: string,
  account: string
): Promise<number> {
  const result = await paladin.ptx.call({
    type: TransactionType.PUBLIC,
    abi: erc20Abi.abi,
    function: "balanceOf",
    to: erc20Address,
    from: caller.lookup,
    data: { account },
  });
  return parseInt(result[0]?.toString() ?? "0");
}

// ---------------------------------------------------------------------------

async function main(): Promise<boolean> {
  // --- Initialization from Imported Config ---
  // Node1 = bank (User1), Node2 = bank2 (User2). bank3 is used only by
  // verify-privacy.ts as the non-participant; index.ts needs just 2 nodes.
  if (nodeConnections.length < 2) {
    logger.error(
      "The environment config must provide at least 2 nodes for this scenario."
    );
    return false;
  }

  logger.log("Initializing Paladin clients from the environment configuration...");
  const clients = nodeConnections.map((node) => new PaladinClient(node.clientOptions));
  const [paladin1, paladin2] = clients;

  // Fixed identities (NOT runId-suffixed): user1@bank must be pre-funded once
  // per the run guide; fresh contract addresses each run avoid stale-state
  // conflicts that the runId suffix was protecting against in other examples.
  const [user1] = paladin1.getVerifiers(`user1@${nodeConnections[0].id}`);
  const [user2] = paladin2.getVerifiers(`user2@${nodeConnections[1].id}`);

  // User3: a random EOA — no Paladin node, no key on any node, no funding.
  // It can only RECEIVE; that is the point of the public leg.
  const user3Address = "0x" + crypto.randomBytes(20).toString("hex");

  logger.log("=== ethpar-scenario2: Ethpar Token via Zeto + a plain public send ===");
  logger.log(`    User1 = ${user1.lookup}  (Node1)`);
  logger.log(`    User2 = ${user2.lookup}  (Node2)`);
  logger.log(`    User3 = ${user3Address} (EOA only - no Paladin node)\n`);

  // === 1. DEPLOY + MINT Ethpar Token (public; stands in for an already-deployed token)
  logger.log("1. Deploying public Ethpar Token ERC-20 (StableCoin)...");
  const tokenAddress = await deployERC20(paladin1, user1);
  if (!tokenAddress) return false;
  logger.log(`     EPAR deployed at: ${tokenAddress}`);

  const MINT = 1000;
  logger.log(`   Minting ${MINT} EPAR to User1...`);
  const mintTxId = await mintERC20(paladin1, user1, user1, tokenAddress, MINT);
  const mintBalance = await getERC20Balance(
    paladin1,
    user1,
    tokenAddress,
    await user1.address()
  );
  logger.log(`     User1 public EPAR balance: ${mintBalance}\n`);

  // === 2. DEPLOY Zeto_Anon token + bind EPAR (setERC20, one-shot onlyOwner) ==
  logger.log("2. Deploying Zeto_Anon private token...");
  const zetoFactory = new ZetoFactory(paladin1, "zeto");
  const zeto = await zetoFactory
    .newZeto(user1, { tokenName: "Zeto_Anon" })
    .waitForDeploy(LONG_POLL_TIMEOUT); // private deploys need the long timeout
  if (!checkDeploy(zeto)) return false;
  logger.log(`     Zeto token deployed at: ${zeto.address}`);

  logger.log("   Binding EPAR to the Zeto token (setERC20)...");
  const setERC20Receipt = await zeto
    .setERC20(user1, { erc20: tokenAddress })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(setERC20Receipt)) return false;
  logger.log("     EPAR bound (one-shot - cannot be re-bound)\n");

  // === 3. DEPOSIT - public boundary: custody moves into the Zeto contract ===
  const DEPOSIT = 100;
  logger.log(`3. User1 depositing ${DEPOSIT} EPAR into the private pool...`);
  const approveTxId = await approveERC20(
    paladin1,
    user1,
    zeto.address,
    tokenAddress,
    DEPOSIT
  );
  const depositReceipt = await zeto
    .deposit(user1, { amount: DEPOSIT })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(depositReceipt)) return false;
  logger.log(
    `     Deposit ok - User1 holds ${DEPOSIT} private coins (boundary visible on ledger)\n`
  );

  // === 4. PRIVATE TRANSFER User1 -> User2 ===================================
  const TRANSFER = 30;
  logger.log(`4. User1 privately transferring ${TRANSFER} to user2@bank2...`);
  const transferReceipt = await zeto
    .transfer(user1, {
      transfers: [{ to: user2, amount: TRANSFER, data: "0x" }],
    })
    .waitForReceipt(LONG_POLL_TIMEOUT); // ZKP generation can be slow
  if (!checkReceipt(transferReceipt)) return false;
  logger.log("     Transfer ok - amount + parties hidden on the base ledger");

  const u1Private = await zeto.balanceOf(user1, { account: user1.lookup });
  const u2Private = await zeto
    .using(paladin2)
    .balanceOf(user2, { account: user2.lookup });
  logger.log(
    `     User1 private balance: ${u1Private.totalBalance} (expect ${DEPOSIT - TRANSFER})`
  );
  logger.log(
    `     User2 private balance: ${u2Private.totalBalance} (expect ${TRANSFER})\n`
  );

  // === 5. WITHDRAW - public boundary: ERC-20 released to User2's address ====
  const WITHDRAW = 30;
  logger.log(`5. User2 withdrawing ${WITHDRAW} back to public EPAR...`);
  const withdrawReceipt = await zeto
    .using(paladin2)
    .withdraw(user2, { amount: WITHDRAW })
    .waitForReceipt(LONG_POLL_TIMEOUT);
  if (!checkReceipt(withdrawReceipt)) return false;
  const u2Public = await getERC20Balance(
    paladin2,
    user2,
    tokenAddress,
    await user2.address()
  );
  logger.log(`     User2 public EPAR balance: ${u2Public} (boundary visible)\n`);

  // === 6. PUBLIC SEND - public-storage pattern: User1 -> User3 EOA ==========
  const SEND = 10;
  logger.log(`6. User1 publicly sending ${SEND} EPAR to User3 (no node)...`);
  const sendTxId = await paladin1.ptx.sendTransaction({
    type: TransactionType.PUBLIC,
    from: user1.lookup,
    to: tokenAddress,
    abi: erc20Abi.abi,
    function: "transfer",
    data: { to: user3Address, value: SEND },
  });
  const sendReceipt = await paladin1.pollForReceipt(
    sendTxId,
    LONG_POLL_TIMEOUT
  );
  if (!checkReceipt(sendReceipt)) return false;
  const u3Balance = await getERC20Balance(
    paladin1,
    user1,
    tokenAddress,
    user3Address
  );
  logger.log(
    `     User3 public EPAR balance: ${u3Balance} (expect ${SEND}) - received with no Paladin setup\n`
  );

  // === 7. SUMMARY + save contract data ======================================
  logger.log("=== ethpar-scenario2 example complete ===");
  logger.log("  - deposit/withdraw boundaries: publicly visible");
  logger.log("  - private transfer: parties + amount hidden");
  logger.log("  - public send: fully visible, recipient needed no node");

  const contractData: ContractData = {
    tokenAddress,
    zetoAddress: zeto.address,
    tokenName: "Zeto_Anon",
    user3Address,
    txIds: {
      tokenDeploy: "", // deploy tx id not retained by helper
      tokenMint: mintTxId,
      setERC20: setERC20Receipt.id,
      approve: approveTxId,
      deposit: depositReceipt.id,
      transfer: transferReceipt.id,
      withdraw: withdrawReceipt.id,
      publicSend: sendTxId,
    },
    identities: { user1: user1.lookup, user2: user2.lookup },
    addresses: {
      user1: await user1.address(),
      user2: await user2.address(),
    },
    amounts: {
      mint: MINT,
      deposit: DEPOSIT,
      transfer: TRANSFER,
      withdraw: WITHDRAW,
      publicSend: SEND,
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

export { main };

if (require.main === module) {
  main()
    .then((success) => {
      if (success) {
        logger.log("\nethpar-scenario2 example completed successfully!");
        process.exit(0);
      } else {
        logger.error("\nethpar-scenario2 example failed!");
        process.exit(1);
      }
    })
    .catch((error: unknown) => {
      logger.error("\nethpar-scenario2 example crashed:", error);
      process.exit(1);
    });
}
