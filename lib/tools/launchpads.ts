import { getAddress, keccak256, toHex, type Address } from "viem";

// Launchpads and Uniswap v4 contracts on Elysium (chain 99901). Verified on 2026-12-10:
//  - PoolManager, StateView: Uniswap's official deployment file for 99901
//    (github.com/Uniswap/contracts/deployments/99901.md) and Bitquery's Elysium Launchpads page agree.
//    HyperEVM (999) uses different addresses; its PoolManager has no code on Elysium.
//  - Montra hook and launcher: Bitquery's Elysium Launchpads page. Every transaction sent to the launcher
//    (selector 0x579ba2d5) emitted a PoolManager Initialize event with this hook (25 of 25 checked).
//  - All four contracts have code on our RPC.
//  - A Montra launch with 0 HYPE reverts with IncorrectValue(): launches always carry value, which is
//    why discovery through the provider's transfer index sees every direct launch.

export const UNISWAP_V4 = {
  poolManager: getAddress("0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1"),
  stateView: getAddress("0x27eD73aE0652fdCf71d6793412A7525f32bE9dfE"),
  /** UniversalRouter v2.2.0 and v2.1.2: transfers to them count as sells. */
  universalRouters: [
    getAddress("0x1B341FDD55d56F8E08409A2C25DDFad93Eb03C1a"),
    getAddress("0xA13f7611115752DEB2B13813BDDE16A5073e4b45"),
  ],
} as const;

/** Multicall3 (same address on most EVM chains; has code on Elysium). */
export const MULTICALL3 = getAddress("0xcA11bde05977b3631167028862bE2a173976CA11");

export type Launchpad = {
  id: "montra";
  name: string;
  poolManager: Address;
  hook: Address;
  /** Contract the creator's wallet calls to launch (Transaction.To). */
  launcher: Address;
};

export const LAUNCHPADS: Launchpad[] = [
  {
    id: "montra",
    name: "Montra",
    poolManager: UNISWAP_V4.poolManager,
    hook: getAddress("0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec"),
    launcher: getAddress("0x38d3ef3a06d18fa3286fb5deafe611be725fcd15"),
  },
];

/** Launchpads known on Elysium but not checked yet (named in Bitquery's docs). */
export const LAUNCHPADS_NOT_CHECKED = ["Ascend", "Eleos", "Kleos", "BOXA", "Volta", "ElysPump"];

export const TOPICS = {
  initialize: keccak256(toHex("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")),
  swap: keccak256(toHex("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")),
  erc20Transfer: keccak256(toHex("Transfer(address,address,uint256)")),
} as const;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
