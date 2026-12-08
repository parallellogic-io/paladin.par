// Regenerates src/zeto-abis/TimelockController.json from the OpenZeppelin
// TimelockController vendored in the stable-coin repo (sibling of paladin.par
// under ~/kurtosis). stable-coin's src/ is NOT modified - the contract is
// compiled by path:
//   cd ~/kurtosis/stable-coin
//   forge build lib/openzeppelin-contracts/contracts/governance/TimelockController.sol
// then: npm run sync-timelock
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
// scripts/ -> ethpar-scenario3 -> examples -> paladin.par -> kurtosis/stable-coin
const src = path.resolve(
  scriptDir,
  "../../../../stable-coin/out/TimelockController.sol/TimelockController.json"
);
const dst = path.resolve(scriptDir, "../src/zeto-abis/TimelockController.json");

const artifact = JSON.parse(readFileSync(src, "utf8"));
const bytecode = artifact.bytecode?.object;
if (!bytecode || typeof bytecode !== "string" || bytecode === "0x") {
  throw new Error(
    `No bytecode.object found in ${src} - run the forge build above in stable-coin first`
  );
}

mkdirSync(path.dirname(dst), { recursive: true });
writeFileSync(
  dst,
  JSON.stringify(
    {
      abi: artifact.abi,
      bytecode: bytecode.startsWith("0x") ? bytecode : "0x" + bytecode,
    },
    null,
    2
  ) + "\n"
);
console.log(`Wrote ${dst} (${artifact.abi.length} ABI entries)`);
