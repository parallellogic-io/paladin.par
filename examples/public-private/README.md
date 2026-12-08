# Example: Public + Private — wrapped ETH via Zeto, then a public send

This example mirrors `public-private.puml`: **User1** (`user1@bank`) deploys a
wrapped-ETH stand-in ERC-20 (`SampleERC20`), binds it to a `Zeto_Anon` token via
`setERC20`, deposits 100 (public boundary), transfers 30 privately to **User2**
(`user2@bank2`), and User2 withdraws 30 (public boundary). User1 then sends a
plain `TransactionType.PUBLIC` wETH `transfer` to **User3** — a random EOA with
no Paladin node, proving public txs need no Paladin setup.

- Private-side tutorial: [private-stablecoin](https://LFDT-Paladin.github.io/paladin/head/tutorials/private-stablecoin/) (this is a KYC-free `Zeto_Anon` variant)
- Public-side tutorial: [public-storage](https://LFDT-Paladin.github.io/paladin/head/tutorials/public-storage/) (same `ptx.sendTransaction` `PUBLIC` pattern)
- Kurtosis run guide: `~/Documents/kurtosis/paladin-configs-merge-kurtosis/paladin-notes-public-private.txt`

## Pre-requisites

Run the common [setup steps](../README.md) before running the example.

## Running the example

```shell
npm install           # install dependencies
npm run copy-abi      # copy the SampleERC20 ABI
npm run start         # run the example
npm run verify        # privacy assertions (bank3 must see nothing private)
```

## Source files

- `src/index.ts` — the example
- `src/verify-privacy.ts` — re-runs the privacy assertions against the saved `contract-data-<ts>.json`
- `src/contract-data.ts` — the saved-data shape shared by both
