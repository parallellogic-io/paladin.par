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

// Shape of the contract-data-<ts>.json file saved by index.ts and
// re-read by verify-privacy.ts.
export interface ContractData {
  tokenAddress: string; // public ERC-20 (StableCoin EPAR — the Ethpar token)
  zetoAddress: string; // deployed Zeto_Anon token bound to EPAR (UUPS proxy)
  timelockAddress: string; // OZ TimelockController - owner of the Zeto proxy after hand-off
  minDelay: number; // timelock minDelay (seconds) - TIMELOCK_MIN_DELAY_SECONDS
  tokenName: string;
  user3Address: string; // random EOA receiving the public send (no Paladin node)
  txIds: {
    tokenDeploy: string;
    tokenMint: string;
    setERC20: string;
    timelockDeploy: string; // public - TimelockController deploy
    transferOwnership: string; // public - Zeto proxy owner user1 -> timelock
    approve: string;
    deposit: string; // private — boundary custody move is public
    transfer: string; // private
    withdraw: string; // private — boundary release is public
    publicSend: string; // public EPAR transfer to user3 EOA
  };
  identities: {
    user1: string; // user1@bank (node1)
    user2: string; // user2@bank2 (node2)
  };
  addresses: {
    user1: string;
    user2: string;
  };
  amounts: {
    mint: number;
    deposit: number;
    transfer: number;
    withdraw: number;
    publicSend: number;
  };
  timestamp: string;
}
