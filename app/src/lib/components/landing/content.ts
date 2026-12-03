export const steps = [
  {
    number: "001",
    title: "Paste a wallet",
    body: "Airbag reads your Jupiter, Pacifica and Phoenix positions with their liquidation prices. Read-only, nothing to sign.",
    tag: "Read-only",
  },
  {
    number: "002",
    title: "Pick a limit and a window",
    body: "Drag the limit on the chart, choose 15 minutes to 7 days, and see the premium before you pay.",
    tag: "15 min to 7 days",
  },
  {
    number: "003",
    title: "Get paid on touch",
    body: "If Pyth or Chainlink touches your limit while the cover is active, the payout goes straight to your wallet.",
    tag: "Paid on-chain",
  },
];
export const markets = [
  {
    name: "SOL-PERP",
    price: "$150.00",
    limit: "$142.50",
    premium: "3.40",
    cap: "25,000",
    demo: false,
  },
  {
    name: "BTC-PERP",
    price: "$97,400.00",
    limit: "$92,530.00",
    premium: "1.90",
    cap: "25,000",
    demo: false,
  },
  {
    name: "ETH-PERP",
    price: "$3,610.00",
    limit: "$3,429.50",
    premium: "2.80",
    cap: "25,000",
    demo: false,
  },
  {
    name: "DEMO-SOL",
    price: "$150.00",
    limit: "$142.50",
    premium: "6.00",
    cap: "2,500",
    demo: true,
  },
];
export const rules = [
  ["payout", "Payout", "Locked in the vault when you buy"],
  ["oracles", "Oracles", "Pyth and Chainlink, owner and feed ID checked"],
  ["exposure", "Exposure", "Capped at 25% of the vault per asset and side"],
  [
    "pause",
    "Pause",
    "Stops new covers only; claims, expiries and unlocked withdrawals keep working",
  ],
  ["trigger", "Trigger", "Anyone can call it; payout goes to the owner"],
  ["activation", "Activation", "Cover starts 2 minutes after purchase"],
];
export const stats = [
  ["Vault", "100,000.00"],
  ["Locked for claims", "18,240.00"],
  ["Premiums earned", "2,914.50"],
  ["Claims paid", "1,320.00"],
];
export const exposure = [
  { label: "SOL LONG", value: 9.1 },
  { label: "BTC LONG", value: 5.2 },
  { label: "ETH SHORT", value: 3.9 },
];
export const glossary = [
  ["Limit", "The oracle price that triggers your payout."],
  ["Window", "How long the cover runs, 15 minutes to 7 days."],
  ["Touch", "Any Pyth or Chainlink price at or past the limit."],
  ["Payout", "A fixed amount, locked in the vault when you buy."],
];
export const questions = [
  {
    question: "Is this the same as my exchange liquidating me?",
    answer:
      "No. Airbag pays when the Pyth or Chainlink price touches your limit. Your exchange may use a different price, so the default limit sits 0.5% inside your liquidation price.",
  },
  {
    question: "What happens if the price never touches my limit?",
    answer: "The cover expires at the end of the window. The premium stays in the vault.",
  },
  {
    question: "Who pays the claims?",
    answer:
      "The vault. LPs deposit aUSDC, earn the premiums and pay the claims. Every cover locks its full payout when you buy.",
  },
  {
    question: "Can the team block or cancel a payout?",
    answer:
      "No. Anyone can trigger a claim once the on-chain price tape proves a touch. The payout goes straight to the cover owner. The program is upgradeable during the hackathon.",
  },
  {
    question: "Is this real money?",
    answer:
      "No. Airbag runs on Solana devnet with test aUSDC. It has no real value. Never send real funds or reuse a burner key on mainnet.",
  },
];
export const docsUrl = "https://github.com/oxelmour/airbag/blob/main/docs/airbag-decisions.md";
export const githubUrl = "https://github.com/oxelmour/airbag";
