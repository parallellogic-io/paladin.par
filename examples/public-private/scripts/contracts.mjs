import { copyFile } from "copy-file";

// Copy the SampleERC20 ABI (stands in for a wrapped-ETH ERC-20; swap for
// StableCoin.sol's ABI later) from the shared zeto-abis folder.
await copyFile(
  "../common/contracts/zeto-abis/SampleERC20.json",
  "src/zeto-abis/SampleERC20.json"
);
