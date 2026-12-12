# Developer-experience feedback

These are notes from building Leftur with cardano-init, contracts-library,
Aiken, MeshJS and Yaci DevKit during the hackathon. Each item is something we
ran into, what it cost us, and a suggestion.

Setup: macOS on Apple Silicon, Aiken v1.1.24, `@meshsdk/core` 2.0.1,
`contracts-library-aiken` v0.1.0, `@contracts-library/meshjs` 0.2.0, and the
Yaci DevKit npm CLI.

## cardano-init

**What worked well**

- `cardano-init --contracts-library -d yaci` gave us a project that built and
  passed its tests on the first run. The `blueprint/` and `.env` interface
  contract kept the on-chain and off-chain code decoupled.
- `cardano-init doctor` caught missing tools before we started.
- The devnet `just test` script starts an ephemeral devnet, runs the tests and
  always tears it down. It saved us from writing that lifecycle ourselves.

**Friction**

- **Default network.** The scaffold defaults to `preview`, but the hackathon
  targets Preprod, so we had to change `.env` and the docs. Suggestion: a
  `--network` flag at init time.
- **Removing the example.** Replacing the gift-card example meant deleting
  files in four places:
  - `validators/giftcard.ak`, plus two `lib/` modules;
  - three off-chain sources and their tests;
  - the bundler import;
  - the spec, plus the README and `AGENTS.md` text.

  Suggestion: a `cardano-init --bare` flag, or a single documented list of
  example files.
- **Provider keys.** `off-chain/.env.example` only covers Demeter, so we added
  Blockfrost and Koios key support ourselves. A provider switch in the
  generated `node.ts` would help.

## contracts-library

**What worked well**

- **`vesting/linear` composes well.** Its pluggable `Credential` beneficiary
  let us make "whoever holds the Position NFT" the beneficiary:
  - the beneficiary is the vault's own script hash;
  - the vault checks for the NFT, then calls `linear.validate_claim`
    unmodified.

  So the unlock arithmetic, anti-merge, anti double-satisfaction and datum
  immutability are all the library's audited-by-design code, not ours.
- `settings_typed` with `get_settings_datum` made authenticated protocol
  parameters a one-liner in each validator.

**Friction**

- **Script approval.** To present our script's approval to
  `linear.validate_claim`, we rebuild the transaction with a synthetic
  withdrawal entry (`withdrawals: [Pair(Script(own), 0)]`), because
  authorization is read from the transaction's withdrawals. It works, but it
  is not obvious. Suggestion: a `validate_claim_authorized(datum, own_input,
  tx)` entry point for callers that have already done authorization, or a
  documented "embedding" pattern.
- **Shape of `settings_typed` values.** It only accepts values shaped
  `Constr(0, [_])`. Our first `LefturParams` had four fields and failed at
  launch without a clear message. We found the rule in the source and wrapped
  the params in a one-field `ProtocolSettings`. Suggestion: state the shape
  requirement in the README, and fail with a descriptive error off-chain.
- **Minimum UTxO on Settings launch.** `launchParts` defaulted the Settings
  output to 1.5 ADA. With our datum (an address and three integers) the
  ledger required about 1.53 ADA:
  `output holds 1500000 lovelace, less than 1525740`. We fixed it by passing
  `minUtxoLovelace`. Suggestion: compute the minimum from the datum size, or
  raise the default.
- **Clock source.** The off-chain Settings helpers take time from
  `blocks/latest`, which not every provider serves (Koios). We added a
  fallback.

## Aiken

**What worked well**

- `aiken check` is fast. We have 66 tests, including property tests with
  `aiken-lang/fuzz`, and a full run takes seconds.
- Labelled failures (`fail` tests) made it easy to assert that attacks are
  rejected.
- Multi-handler validators (`mint` and `spend` in one script) let the
  Position NFT policy ID equal the vault hash, with no parameter cycle.

**Friction**

- **Name clash.** A `lib/leftur/vault.ak` module and a validator named
  `vault` clash with a "duplicate name" error. We had to alias the import
  (`use leftur/vault as vault_logic`).
- **Fuzzer arguments.** Fuzzer arguments must be literal: `fuzz.int_between(1,
  total - 1)` is rejected. This pushed constants into the test bodies.
- **Expected failures in property tests.** A property test cannot assert
  "this case fails" for some inputs, because there is no try/catch. We split
  each property into a passing test and a `fail` test.
- **Type names changed between stdlib versions.** `Value` became `Assets`,
  and `Interval<Int>` became `Interval`, so older examples online no longer
  compile.

## MeshJS 2

**What worked well**

- The new `TxBuilder` (with parts such as `spend.plutus`, `mint.plutus`,
  `referenceInput`, `validity` and `guard.pubKey`) reads like the transaction
  itself.
- Redeemers that receive `tx.output(label)` make "the index of my vault
  output" easy to express.

**Friction**

- **New UTxO shape.** `readPayer` returns `{ txHash, outputIndex, address,
  value }`, while providers still return `{ input, output }` UTxOs, so we
  convert between the two. The migration notes do not mention this.
- **Browser bundling.** Using the SDK from a Vite app through a `file:`
  dependency failed to resolve `vite-plugin-node-polyfills/shims/*` from the
  linked package. We needed explicit `resolve.alias` entries and `dedupe` for
  `@meshsdk/*`. A documented Vite recipe for Mesh 2 would save hours.

## Yaci DevKit

**What worked well**

- A local chain with a Blockfrost-compatible API and a faucet admin API in
  one command. The same off-chain code runs against the devnet and Preprod.

**Friction**

- **Apple Silicon.** The bundled `cardano-node` is x86_64 only and fails with
  `Bad CPU type in executable` until Rosetta is installed. Suggestion: check
  for Rosetta in `cardano-init doctor`, or ship arm64 binaries.
- **Time horizon.** Our first partial claim set a 15-minute validity upper
  bound and failed with `TimeTranslationPastHorizon`. The devnet's slot
  horizon is shorter than on public networks. We now leave the upper bound
  open unless we need one, for example for a listing expiry. Suggestion:
  document the devnet's safe-zone length.
- **Stopping the devnet.** The npm CLI has no `down` command. A persistent
  devnet and `just test` fight over ports unless the first is killed by hand.
