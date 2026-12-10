# contracts/

`ImdChristmasTreeV3.sol` and its two internal libraries, plus the ABI, copied unchanged from the published V3 repository at `8a39779ce18a3862887d89a0f3f86149a35702ae`. This task deploys nothing. The files are here so the mainnet bytecode can be checked again: build with solc 0.8.30, optimizer 200 runs, Cancun, `bytecode_hash = "none"`, `cbor_metadata = false` (`foundry.toml`), then compare against `eth_getCode` with the seven immutable words masked. See ../VALIDATION.md.
