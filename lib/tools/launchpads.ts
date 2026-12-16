import { getAddress, keccak256, toHex, type Address } from "viem";

// Launchpads and Uniswap contracts on Robinhood Chain (chain 4663). Checked on 2026-12-16:
//  - PoolManager, StateView, UniversalRouter, v2/v3 factories: Uniswap's official deployment file for 4663
//    (github.com/Uniswap/contracts/deployments/4663.md); all have code on the chain.
//  - Pons V2 (factory, LaunchAndBuy router, meme hook, locker, graduation executor): Bitquery's Pons API page.
//    On the chain, 40 of 40 recent TokenLaunched events came from this factory, and in every one the
//    `deployer` was the transaction signer (35 through the router's launchAndBuy, 4 calling the factory).
//  - A Pons token is minted to its own bonding curve (one contract per token, named in TokenLaunched). It is
//    bought and sold on the curve until 4.2 ETH is raised, then graduates to a Uniswap v4 pool with the Pons
//    meme hook. Fixed supply: 1,000,000,000 tokens with 18 decimals.
//  - Pons V1 (PonsLaunchFactory) no longer launches tokens and is not read.

export const UNISWAP_V4 = {
  poolManager: getAddress("0x8366a39cc670b4001a1121b8f6a443a643e40951"),
  stateView: getAddress("0xf3334192d15450cdd385c8b70e03f9a6bd9e673b"),
  /** UniversalRouter v2.1.2: transfers to it count as sells. */
  universalRouters: [getAddress("0x204FAca1764B154221e35c0d20aBb3c525710498")],
} as const;

/**
 * Uniswap v2 and v3 factories on Robinhood Chain, from the same deployment file. Pools for a token are found
 * from these factories' own creation events (lib/tools/uniswap-pools.ts): only the factory can emit them.
 */
export const UNISWAP_FACTORIES = {
  v2: getAddress("0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f"),
  v3: getAddress("0x1f7d7550b1b028f7571e69a784071f0205fd2efa"),
} as const;

/** Multicall3 (same address on most EVM chains; has code on Robinhood Chain). */
export const MULTICALL3 = getAddress("0xcA11bde05977b3631167028862bE2a173976CA11");

export type Launchpad = {
  id: "pons";
  name: string;
  poolManager: Address;
  /** Hook of the Uniswap v4 pools that graduated tokens trade in. */
  hook: Address;
  /** Contract that emits TokenLaunched. */
  factory: Address;
  /** Contract most creators call to launch and buy in one transaction. */
  launcher: Address;
  /** Every contract a creator's wallet calls (and pays ETH to) to launch: the router and the factory. */
  launchers: Address[];
  /** Other launchpad contracts that hold or move tokens (labelled on reports, not holders). */
  contracts: { address: Address; label: string }[];
};

const PONS_FACTORY = getAddress("0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e");
const PONS_ROUTER = getAddress("0xe33e9e479df8802cb0866d5d05258bec4cf62948");

export const LAUNCHPADS: Launchpad[] = [
  {
    id: "pons",
    name: "Pons",
    poolManager: UNISWAP_V4.poolManager,
    hook: getAddress("0xe5e702641ea86f4ae6cc3cdaed2b886f976be044"),
    factory: PONS_FACTORY,
    launcher: PONS_ROUTER,
    launchers: [PONS_ROUTER, PONS_FACTORY],
    contracts: [
      { address: getAddress("0x267444d099b10fb5ed7c3cc7b7c767adca574952"), label: "Pons locker" },
      { address: getAddress("0xc7819b64a1daecd7ec19856d026cb14efbd89046"), label: "Pons graduation" },
      { address: getAddress("0x42df2a798f82289e177311362e8f5ccc45c1219c"), label: "Pons buyback vault" },
      { address: getAddress("0xd3afeb2a57f70ef218aa82451c51b2fb0416ac9e"), label: "Pons fee escrow" },
    ],
  },
];

/** Pons V2 facts (Bitquery's Pons API page; supply and decimals checked on the chain). */
export const PONS = {
  totalSupplyRaw: BigInt(10) ** BigInt(27),
  /** ETH a native-quoted curve raises before the token graduates. */
  graduationEth: "4.2",
} as const;

/** Launchpads known on Robinhood Chain but not checked yet. */
export const LAUNCHPADS_NOT_CHECKED = ["Pools.trade", "hood.fun", "Flap.sh", "Long", "trench.today"];

export const TOPICS = {
  initialize: keccak256(toHex("Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)")),
  swap: keccak256(toHex("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")),
  erc20Transfer: keccak256(toHex("Transfer(address,address,uint256)")),
  /** Pons V2 factory: TokenLaunched(token indexed, curve indexed, deployer indexed, pairToken, launchConfigId, graduationThreshold). */
  tokenLaunched: keccak256(toHex("TokenLaunched(address,address,address,address,uint256,uint256)")),
  /** Pons V2 curve: CurveBuy(buyer indexed, recipient indexed, quoteIn, tokensOut, fee, tax). */
  curveBuy: keccak256(toHex("CurveBuy(address,address,uint256,uint256,uint256,uint256)")),
  /** Pons V2 curve: CurveSell(seller indexed, recipient indexed, tokensIn, quoteOut, fee, tax). */
  curveSell: keccak256(toHex("CurveSell(address,address,uint256,uint256,uint256,uint256)")),
  /** Pons V2 factory: PoolGraduated(token indexed, positionId, tokenAmount, pairTokenAmount). */
  poolGraduated: keccak256(toHex("PoolGraduated(address,uint256,uint256,uint256)")),
} as const;

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;
