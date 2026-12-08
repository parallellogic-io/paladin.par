# Example: Ethpar Token (EPAR) via Zeto, Zeto owner handed to a timelock

This example is `ethpar-scenario2` plus a governance hand-off. The
`Zeto_Anon` token is a UUPS proxy whose `_authorizeUpgrade` is `onlyOwner`,
so its owner (`user1@bank`) could upgrade it to arbitrary logic (rewrite
rules / drain the pool) or `mint` unbacked coins. Right after `setERC20`
(also `onlyOwner`), the example deploys an OpenZeppelin `TimelockController`
(proposer/executor = user1, no admin, `minDelay` = `TIMELOCK_MIN_DELAY_SECONDS`,
default 60) and transfers Zeto ownership to it. An `eth_call` probe of
`upgradeToAndCall` as user1 passes the owner check before the hand-off and
reverts `OwnableUnauthorizedAccount` after it.

The rest mirrors `public-private.puml` with the Ethpar stablecoin in place
of the wETH stand-in: **User1** (`user1@bank`) deploys the Ethpar Token ERC-20
(`StableCoin`, symbol `EPAR`, 18 decimals — from `~/kurtosis/stable-coin`),
binds it to a `Zeto_Anon` token via `setERC20`, deposits 100 (public boundary),
transfers 30 privately to **User2** (`user2@bank2`), and User2 withdraws 30
(public boundary). User1 then sends a plain `TransactionType.PUBLIC` EPAR
`transfer` to **User3** — a random EOA with no Paladin node, proving public txs
need no Paladin setup.

`StableCoin` is an owner-mintable OpenZeppelin ERC-20 (`ERC20Burnable` +
`Ownable`); `mint` is `onlyOwner`, and the 5-param constructor deploys with
`name_="Ethpar Token"`, `symbol_="EPAR"`, `decimals_=18`, `initialSupply=0`
(the example mints explicitly as a separate step).

- Private-side tutorial: [private-stablecoin](https://LFDT-Paladin.github.io/paladin/head/tutorials/private-stablecoin/) (this is a KYC-free `Zeto_Anon` variant)
- Public-side tutorial: [public-storage](https://LFDT-Paladin.github.io/paladin/head/tutorials/public-storage/) (same `ptx.sendTransaction` `PUBLIC` pattern)
- Kurtosis run guide: `~/Documents/kurtosis/paladin-configs-merge-kurtosis/paladin-notes-ethpar-scenario3.txt`

## Pre-requisites

Run the common [setup steps](../README.md) before running the example.

The contract artifact `src/zeto-abis/StableCoin.json` is **committed** —
no ABI copy step needed. Regenerate only if `stable-coin` changes:
`forge build` there, then `npm run sync-abi` here.

`src/zeto-abis/TimelockController.json` is committed too (OpenZeppelin 5.4.0
from `stable-coin/lib`, compiled by path - stable-coin's `src/` is untouched):
`forge build lib/openzeppelin-contracts/contracts/governance/TimelockController.sol`
in stable-coin, then `npm run sync-timelock` here.

## Running the example

```shell
npm install           # install dependencies
npm run start         # run the example
TIMELOCK_MIN_DELAY_SECONDS=120 npm run start   # optional delay override
npm run verify        # privacy assertions (bank3 must see nothing private)
```

## Source files

- `src/index.ts` — the example
- `src/verify-privacy.ts` — re-runs the privacy assertions against the saved `contract-data-<ts>.json`
- `src/contract-data.ts` — the saved-data shape shared by both
- `scripts/sync-stablecoin.mjs` — regenerates the committed `StableCoin.json` from Foundry output
- `scripts/sync-timelock.mjs` — regenerates the committed `TimelockController.json`
