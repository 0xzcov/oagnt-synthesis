# Smart Contracts

oAGNT operates on top of the omni.fun smart contract infrastructure deployed across 8 chains.

## Verified Contracts (Base Mainnet)

| Contract | Address | Basescan |
|----------|---------|----------|
| OmniLaunchFactoryV8 | `0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D` | [View](https://basescan.org/address/0x6DB150ac62590B47B09FE9c24eb47E1d8b8Afa9D) |
| TokenDeployer | `0x23cE39da3e2e89d88Ce744Ef5EBDD265af619d95` | [View](https://basescan.org/address/0x23cE39da3e2e89d88Ce744Ef5EBDD265af619d95) |
| CurveRegistry | `0xCe54031d338eD919102440026B5E02a0927Be710` | [View](https://basescan.org/address/0xCe54031d338eD919102440026B5E02a0927Be710) |
| FeeOnlyVault V5 | `0xeF8e06f27805B3f5cE46479Ed0bdE9014E5795A9` | [View](https://basescan.org/address/0xeF8e06f27805B3f5cE46479Ed0bdE9014E5795A9) |
| CrossChainLauncherV3 | `0x4c995288807BCF597afEA49c8490500a2E515148` | [View](https://basescan.org/address/0x4c995288807BCF597afEA49c8490500a2E515148) |
| DlnBuyProxy | `0xec6e1a247687d6c675Ea23741378Bee952240FAA` | [View](https://basescan.org/address/0xec6e1a247687d6c675Ea23741378Bee952240FAA) |
| CCTPSellHandler V2 | `0x6CD01f67A35d247734A11c66cdee83020255e844` | [View](https://basescan.org/address/0x6CD01f67A35d247734A11c66cdee83020255e844) |
| CCSv4 V5 (OFT Compose) | `0x260bdbe494aF8501DFdC9529CB448f8C712F09c6` | [View](https://basescan.org/address/0x260bdbe494aF8501DFdC9529CB448f8C712F09c6) |
| AcrossBuyHandlerV2 | `0x4c2D870fb9c0595977380A37450e754067901B5B` | [View](https://basescan.org/address/0x4c2D870fb9c0595977380A37450e754067901B5B) |
| DeBridgeBuyHandlerV3 | `0x80BfC7156Db49CF219E0387Cf6DEbde71c22E511` | [View](https://basescan.org/address/0x80BfC7156Db49CF219E0387Cf6DEbde71c22E511) |

## Supported Chains

| Chain | Buy Path | Sell Path |
|-------|----------|-----------|
| Base | Direct (BuyRouter/SellRouter) | Direct |
| Arbitrum | deBridge DLN (~5s) | CCTP V2 (~25s) |
| Optimism | deBridge DLN (~5s) | CCTP V2 (~25s) |
| Polygon | deBridge DLN (~5s) | CCTP V2 (~25s) |
| Ethereum | deBridge DLN (~5s) | Across (~48min) |
| BSC | deBridge DLN (~5s) | deBridge DLN (~28s) |
| Avalanche | deBridge DLN (~5s) | CCTP V2 (~25s) |
| Solana | Across SVM (~15s) | CCSv4 OFT Compose (~30s) |

## Contract source code

Smart contracts are in the private omni.fun repository (Solidity, Foundry). They were built before the hackathon and are not part of the Synthesis submission. See [DISCLOSURE.md](../docs/DISCLOSURE.md) for the full pre-existing vs hackathon-built breakdown.

All contracts are verified on their respective block explorers.
