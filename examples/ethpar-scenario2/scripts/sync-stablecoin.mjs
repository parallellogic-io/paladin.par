// Regenerates src/zeto-abis/StableCoin.json from the Foundry build output in
// the stable-coin repo (sibling of paladin.par under ~/kurtosis).
// Run `forge build` in stable-coin first, then: npm run sync-abi
// The committed file is normalized ({abi, bytecode:"0x…"}) so index.ts works
// exactly like it did with the zeto-format SampleERC20.json.
import { readFileSync, writeFileSync, mkdirSync } from "fs";
import { fileURLToPath } from "url";
import path from "path";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
// scripts/ -> ethpar-scenario2 -> examples -> paladin.par -> kurtosis/stable-coin
const src = path.resolve(
  scriptDir,
  "../../../../stable-coin/out/StableCoin.sol/StableCoin.json"
);
const dst = path.resolve(scriptDir, "../src/zeto-abis/StableCoin.json");

const artifact = JSON.parse(readFileSync(src, "utf8"));
const bytecode = artifact.bytecode?.object;
if (!bytecode || typeof bytecode !== "string" || bytecode === "0x") {
  throw new Error(
    `No bytecode.object found in ${src} - run 'forge build' in stable-coin first`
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
