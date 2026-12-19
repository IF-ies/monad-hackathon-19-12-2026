import fs from "node:fs";
export const abi = JSON.parse(fs.readFileSync("contracts/out/LensEscrow.sol/LensEscrow.json", "utf8")).abi;
