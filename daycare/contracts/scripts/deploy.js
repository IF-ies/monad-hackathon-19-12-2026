const hre = require("hardhat");

async function main() {
  const daycare = await hre.ethers.deployContract("Daycare");
  await daycare.waitForDeployment();
  console.log("Daycare deployed to:", await daycare.getAddress());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
