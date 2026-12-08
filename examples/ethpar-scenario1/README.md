# Example: Payment scenario (bank / processor / 2 customers / merchant)

This example models a private payment flow on a 5-node Paladin network using a
`Zeto_AnonNullifier` cash token and the shared `Atom`/`AtomFactory` contracts
for atomic payouts:

- The **bank** issues cash (`bank` node) and maintains a payout float.
- Two **customers** (`bank3`, `bank4`) each pay the **processor** (`bank2`) privately.
- Each payment settles **atomically** in a single `Atom` base-ledger transaction
  containing two `transferLocked` ops:
  - **Leg A:** the processor's locked payment coins go to the bank (settlement).
  - **Leg B:** the bank's locked float coins go to the **merchant** (`bank5`) —
    fresh ZK outputs with no link to any customer.

## Who sees what

| Party | Sees |
|---|---|
| bank | its mints, leg-A settlements, leg-B payouts — NOT the customer payments |
| processor | both customer payments, its own locks |
| customer1 | only transaction1 |
| customer2 | only transaction2 |
| merchant | only payout coins + opaque payment refs (arriving `FromNode=bank`) |

The example also demonstrates all-or-nothing atomicity: the first payout is
deliberately executed while leg B is not delegated to the Atom, the whole
transaction reverts, then the lock is delegated and the same Atom is retried
successfully.

## Pre-requisites

Run the common [setup steps](../README.md) before running the example.
The node config must list all 5 nodes (see `paladin-node-config-five-node.json`
in the paladin-configs directory).

## Running the example

```shell
npm install           # install dependencies
npm run copy-abi      # copy relevant ABIs (Atom, AtomFactory)
npm run start         # run the example
npm run verify        # re-run the privacy assertions from saved contract data
```
