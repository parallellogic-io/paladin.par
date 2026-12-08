# Example: Ethpar Token (EPAR) via Zeto, then a public send

This example mirrors `public-private.puml` with the Ethpar stablecoin in place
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
- Kurtosis run guide: `~/Documents/kurtosis/paladin-configs-merge-kurtosis/paladin-notes-ethpar-scenario2.txt`

## Pre-requisites

Run the common [setup steps](../README.md) before running the example.

The contract artifact `src/zeto-abis/StableCoin.json` is **committed** —
no ABI copy step needed. Regenerate only if `stable-coin` changes:
`forge build` there, then `npm run sync-abi` here.

## Running the example

```shell
npm install           # install dependencies
npm run start         # run the example
npm run verify        # privacy assertions (bank3 must see nothing private)
```

## Source files

- `src/index.ts` — the example
- `src/verify-privacy.ts` — re-runs the privacy assertions against the saved `contract-data-<ts>.json`
- `src/contract-data.ts` — the saved-data shape shared by both
- `scripts/sync-stablecoin.mjs` — regenerates the committed `StableCoin.json` from Foundry output
