const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying with:", deployer.address);

  const Escrow = await ethers.getContractFactory("ProjectEscrow");
  const escrow = await Escrow.deploy();

  // Ethers v6 uses waitForDeployment(), not deployed()
  await escrow.waitForDeployment();

  console.log("ProjectEscrow deployed to:", await escrow.getAddress());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
