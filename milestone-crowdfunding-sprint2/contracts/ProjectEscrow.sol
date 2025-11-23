// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * Milestone-based crowdfunding with:
 * - Projects with funding goal & deadline
 * - Backers pledge ETH
 * - Creator submits milestones
 * - Backers vote approve / reject
 * - If approved, funds for that milestone are released
 * - If project fails, backers can refund
 *
 * CLEAN, SIMPLE, and SPRINT‑2 READY.
 */

contract ProjectEscrow {
    enum ProjectStatus { Active, Successful, Failed }

    struct Project {
        address creator;
        uint256 fundingGoal;
        uint256 currentFunding;
        uint256 deadline;
        ProjectStatus status;
    }

    struct Milestone {
        uint256 amount;
        bool submitted;
        bool fundsReleased;
        uint256 yesVotes;
        uint256 noVotes;
    }

    uint256 public nextProjectId;

    mapping(uint256 => Project) public projects;
    mapping(uint256 => mapping(address => uint256)) public pledges;
    mapping(uint256 => Milestone[]) public milestones;
    mapping(uint256 => mapping(uint256 => mapping(address => bool))) public hasVoted;

    // ================= EVENTS =================

    event ProjectCreated(
        uint256 indexed projectId,
        address indexed creator,
        uint256 fundingGoal,
        uint256 deadline
    );

    event PledgeMade(
        uint256 indexed projectId,
        address indexed backer,
        uint256 amount
    );

    event MilestoneSubmitted(
        uint256 indexed projectId,
        uint256 indexed milestoneId,
        string title,
        uint256 amount
    );

    event VoteCast(
        uint256 indexed projectId,
        uint256 indexed milestoneId,
        address indexed backer,
        bool approve,
        uint256 weight
    );

    event FundsReleased(
        uint256 indexed projectId,
        uint256 indexed milestoneId,
        uint256 amount,
        address to
    );

    event RefundIssued(
        uint256 indexed projectId,
        address indexed backer,
        uint256 amount
    );

    // ================= HELPERS =================

    modifier onlyCreator(uint256 projectId) {
        require(msg.sender == projects[projectId].creator, "Not creator");
        _;
    }

    // ================= CORE LOGIC =================

    function createProject(
        uint256 fundingGoalWei,
        uint256 deadlineTimestamp
    ) external returns (uint256) {
        require(fundingGoalWei > 0, "Goal must be > 0");
        require(deadlineTimestamp > block.timestamp, "Deadline must be future");

        uint256 id = nextProjectId++;
        projects[id] = Project({
            creator: msg.sender,
            fundingGoal: fundingGoalWei,
            currentFunding: 0,
            deadline: deadlineTimestamp,
            status: ProjectStatus.Active
        });

        emit ProjectCreated(id, msg.sender, fundingGoalWei, deadlineTimestamp);

        return id;
    }

    function pledge(uint256 projectId) external payable {
        Project storage p = projects[projectId];
        require(p.creator != address(0), "Project not found");
        require(block.timestamp < p.deadline, "Funding ended");
        require(msg.value > 0, "Send ETH");

        p.currentFunding += msg.value;
        pledges[projectId][msg.sender] += msg.value;

        emit PledgeMade(projectId, msg.sender, msg.value);

        if (p.currentFunding >= p.fundingGoal) {
            p.status = ProjectStatus.Successful;
        }
    }

    function submitMilestone(
        uint256 projectId,
        string calldata title,
        uint256 amountWei
    ) external onlyCreator(projectId) {
        require(amountWei > 0, "Amount > 0");

        milestones[projectId].push(
            Milestone({
                amount: amountWei,
                submitted: true,
                fundsReleased: false,
                yesVotes: 0,
                noVotes: 0
            })
        );

        uint256 mid = milestones[projectId].length - 1;

        emit MilestoneSubmitted(projectId, mid, title, amountWei);
    }

    function voteOnMilestone(
        uint256 projectId,
        uint256 milestoneId,
        bool approve
    ) external {
        require(pledges[projectId][msg.sender] > 0, "Not backer");
        require(!hasVoted[projectId][milestoneId][msg.sender], "Already voted");

        Milestone storage m = milestones[projectId][milestoneId];
        require(m.submitted, "No milestone");

        uint256 weight = pledges[projectId][msg.sender];

        hasVoted[projectId][milestoneId][msg.sender] = true;

        if (approve) m.yesVotes += weight;
        else m.noVotes += weight;

        emit VoteCast(projectId, milestoneId, msg.sender, approve, weight);
    }

    function releaseFunds(
        uint256 projectId,
        uint256 milestoneId
    ) external onlyCreator(projectId) {
        Milestone storage m = milestones[projectId][milestoneId];
        Project storage p = projects[projectId];

        require(m.submitted, "No milestone");
        require(!m.fundsReleased, "Already released");
        require(m.yesVotes > m.noVotes, "Not approved");
        require(address(this).balance >= m.amount, "Not enough escrow");

        m.fundsReleased = true;
        p.currentFunding -= m.amount;

        (bool ok, ) = p.creator.call{value: m.amount}("");
        require(ok, "Transfer failed");

        emit FundsReleased(projectId, milestoneId, m.amount, p.creator);
    }

    function requestRefund(uint256 projectId) external {
        Project storage p = projects[projectId];

        require(block.timestamp > p.deadline, "Not ended");
        require(p.currentFunding < p.fundingGoal, "Goal met");

        uint256 pledged = pledges[projectId][msg.sender];
        require(pledged > 0, "Nothing pledged");

        pledges[projectId][msg.sender] = 0;
        p.currentFunding -= pledged;

        (bool ok, ) = msg.sender.call{value: pledged}("");
        require(ok, "Refund failed");

        emit RefundIssued(projectId, msg.sender, pledged);
    }
}
