const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

describe("ProjectEscrow – Full Test Suite", function () {

  async function deployFixture() {
    const [creator, backer1, backer2, rando] = await ethers.getSigners();

    const Escrow = await ethers.getContractFactory("ProjectEscrow", creator);
    const escrow = await Escrow.deploy();
    await escrow.waitForDeployment();

    const now = await time.latest();
    const deadline = now + 86400; // +1 day

    const goal = ethers.parseEther("1");
    await escrow.createProject(goal, deadline);

    const projectId = 0;
    return { escrow, creator, backer1, backer2, rando, projectId, goal, deadline };
  }

  // 1
  it("creates a project with correct params", async () => {
    const { escrow, creator, projectId, goal, deadline } = await loadFixture(deployFixture);
    const project = await escrow.projects(projectId);
    expect(project.creator).to.equal(creator.address);
    expect(project.fundingGoal).to.equal(goal);
    expect(project.deadline).to.equal(deadline);
  });

  // 2
  it("reverts project creation if goal = 0", async () => {
    const [creator] = await ethers.getSigners();
    const Escrow = await ethers.getContractFactory("ProjectEscrow", creator);
    const escrow = await Escrow.deploy();
    await escrow.waitForDeployment();
    const future = (await time.latest()) + 1000;
    await expect(escrow.createProject(0n, future)).to.be.revertedWith("Goal must be > 0");
  });

  // 3
  it("reverts project creation if deadline is in the past", async () => {
  const [creator] = await ethers.getSigners();
  const Escrow = await ethers.getContractFactory("ProjectEscrow", creator);
  const escrow = await Escrow.deploy();
  await escrow.waitForDeployment();

  const now = await time.latest();          // BigInt
  const past = now - 1n;                    // BigInt math only
  await expect(escrow.createProject(1n, past))
    .to.be.revertedWith("Deadline must be future");
});


  // 4
  it("accepts pledges and tracks balances", async () => {
    const { escrow, projectId, backer1 } = await loadFixture(deployFixture);
    const amt = ethers.parseEther("0.2");

    await expect(escrow.connect(backer1).pledge(projectId, { value: amt }))
      .to.changeEtherBalances([backer1, escrow], [-amt, amt]);

    const pledged = await escrow.pledges(projectId, backer1.address);
    expect(pledged).to.equal(amt);
  });

  // 5
  it("reverts pledge after deadline", async () => {
    const { escrow, projectId, deadline, backer1 } = await loadFixture(deployFixture);
    await time.increaseTo(deadline + 1);
    await expect(escrow.connect(backer1).pledge(projectId, { value: 1 }))
      .to.be.revertedWith("Funding ended");
  });

  // 6
  it("only creator can submit milestones", async () => {
    const { escrow, projectId, creator, backer1 } = await loadFixture(deployFixture);
    const amount = ethers.parseEther("0.05");

    await expect(
      escrow.connect(creator).submitMilestone(projectId, "M1", amount)
    ).to.not.be.reverted;

    await expect(
      escrow.connect(backer1).submitMilestone(projectId, "X", amount)
    ).to.be.revertedWith("Not creator");
  });

  // 7
  it("reverts milestone submission with zero amount", async () => {
    const { escrow, projectId, creator } = await loadFixture(deployFixture);
    await expect(
      escrow.connect(creator).submitMilestone(projectId, "Zero", 0)
    ).to.be.revertedWith("Amount > 0");
  });

  // 8
  it("only backers can vote + duplicate vote reverts", async () => {
    const { escrow, projectId, creator, backer1, rando } = await loadFixture(deployFixture);

    await escrow.connect(backer1).pledge(projectId, { value: ethers.parseEther("0.1") });

    await escrow.connect(creator)
      .submitMilestone(projectId, "M1", ethers.parseEther("0.05"));
    const milestoneId = 0;

    await expect(
      escrow.connect(rando).voteOnMilestone(projectId, milestoneId, true)
    ).to.be.revertedWith("Not backer");

    await escrow.connect(backer1).voteOnMilestone(projectId, milestoneId, true);

    await expect(
      escrow.connect(backer1).voteOnMilestone(projectId, milestoneId, true)
    ).to.be.revertedWith("Already voted");
  });

  // 9
  it("accumulates weighted votes correctly", async () => {
  const { escrow, projectId, creator, backer1 } = await loadFixture(deployFixture);

  await escrow.connect(backer1).pledge(projectId, { value: ethers.parseEther("0.3") });
  await escrow.connect(creator).submitMilestone(projectId, "M1", ethers.parseEther("0.1"));

  await escrow.connect(backer1).voteOnMilestone(projectId, 0, true);

  const m = await escrow.milestones(projectId, 0);
  const approvalWeight = m[3]; // <- index 3, returns BigInt
  expect(approvalWeight).to.equal(ethers.parseEther("0.3"));
});


  // 10
  it("releases funds after approval", async () => {
  const { escrow, projectId, creator, backer1 } = await loadFixture(deployFixture);

  await escrow.connect(backer1).pledge(projectId, { value: ethers.parseEther("0.2") });
  const payout = ethers.parseEther("0.05");
  await escrow.connect(creator).submitMilestone(projectId, "M1", payout);
  await escrow.connect(backer1).voteOnMilestone(projectId, 0, true);

  const before = await ethers.provider.getBalance(creator.address);
  const tx = await escrow.connect(creator).releaseFunds(projectId, 0);
  const rc = await tx.wait();
  const gas = rc.gasUsed * rc.effectiveGasPrice; // BigInt
  const after = await ethers.provider.getBalance(creator.address);

  // after + gas - before == payout  (all BigInt)
  const delta = after + gas - before;
  expect(delta).to.equal(payout);
});


  // 11
  it("reverts fund release if not approved", async () => {
    const { escrow, projectId, creator, backer1 } = await loadFixture(deployFixture);
    await escrow.connect(backer1).pledge(projectId, { value: ethers.parseEther("0.2") });

    await escrow.connect(creator)
      .submitMilestone(projectId, "M1", ethers.parseEther("0.1"));

    await expect(
      escrow.connect(creator).releaseFunds(projectId, 0)
    ).to.be.revertedWith("Not approved");
  });

  // 12
  it("refund works only after deadline + unmet goal", async () => {
  const { escrow, projectId, backer1, deadline } = await loadFixture(deployFixture);
  const pledge = ethers.parseEther("0.1");
  await escrow.connect(backer1).pledge(projectId, { value: pledge });

  await expect(escrow.connect(backer1).requestRefund(projectId))
    .to.be.revertedWith("Not ended");

  await time.increaseTo(deadline + 1n); // keep as BigInt

  const before = await ethers.provider.getBalance(backer1.address);
  const tx = await escrow.connect(backer1).requestRefund(projectId);
  const rc = await tx.wait();
  const gas = rc.gasUsed * rc.effectiveGasPrice;
  const after = await ethers.provider.getBalance(backer1.address);

  const delta = after + gas - before; // BigInt math
  expect(delta).to.equal(pledge);
});


  // 13
  it("reverts refund if user pledged nothing", async () => {
    const { escrow, projectId, rando, deadline } = await loadFixture(deployFixture);
    await time.increaseTo(deadline + 1);

    await expect(
      escrow.connect(rando).requestRefund(projectId)
    ).to.be.revertedWith("Nothing pledged");
  });

  // 14
  it("prevents releasing funds twice", async () => {
    const { escrow, projectId, creator, backer1 } = await loadFixture(deployFixture);

    await escrow.connect(backer1).pledge(projectId, { value: ethers.parseEther("0.2") });
    await escrow.connect(creator)
      .submitMilestone(projectId, "M1", ethers.parseEther("0.05"));

    await escrow.connect(backer1).voteOnMilestone(projectId, 0, true);

    await escrow.connect(creator).releaseFunds(projectId, 0);

    await expect(
      escrow.connect(creator).releaseFunds(projectId, 0)
    ).to.be.revertedWith("Already released");
  });

});
