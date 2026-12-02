import { parseTopHolders } from "../src/coingecko";

// Real shape from docs.coingecko.com (top_holders example)
const real = {
  data: {
    id: "solana_Dfh5DzRgSvvCFDoYc2ciTkMrbDfRKybA4SoFbPmApump",
    type: "top_holder",
    attributes: {
      last_updated_at: "2026-05-28T03:21:51.545Z",
      holders: [
        { rank: 1, address: "u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w", label: "Wallet 1", amount: "310021323.445634", percentage: "31.0041", value: "6157733.22" },
        { rank: 2, address: "28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV", percentage: "12.5" },
      ],
    },
  },
};
const out = parseTopHolders(real);
console.log("real shape:", JSON.stringify(out));
if (!out || out.length !== 2 || out[0].address !== "u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w" || out[0].pct !== 31.0041 || out[1].pct !== 12.5) {
  console.error("FAIL: real shape not parsed"); process.exit(1);
}
// Old (wrong) array shape still handled
const legacy = { data: [{ attributes: { address: "AAA", percentage: 5 } }] };
console.log("legacy shape:", JSON.stringify(parseTopHolders(legacy)));
// Garbage shape -> null, never throws
console.log("garbage:", parseTopHolders({ data: "nope" }), parseTopHolders(null), parseTopHolders({}));
console.log("ALL PASS");
