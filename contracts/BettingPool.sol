// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20 {
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/**
 * @title BettingPool
 * @notice Eco Calls — Decentralized Prediction Protocol on Arc Testnet
 * @dev    Admins create predictions. Users bet YES or NO with USDC (6 decimals).
 *         Winners split the pool proportionally by bet size, less a 3% protocol fee
 *         charged strictly on winning profit (never on principal or refunds).
 *         Empty opposing side or admin-cancelled markets refund 100% with 0% fee.
 *         Every market must be locked (or past deadline) before declaring a winner.
 *         Dedicated resolver role can ONLY lock markets (cannot declare winners or touch funds).
 *         Permanent cold admins (ADMIN_ONE / ADMIN_TWO) with no ownership-transfer backdoor.
 *         Deployed on Arc Testnet — Chain ID: 5042002
 */
contract BettingPool {
    uint256 public constant MIN_BET          = 100_000; // 0.1 USDC (6 decimals)
    uint256 public constant PROTOCOL_FEE_BPS = 300;     // 3.00% fee on profit only
    uint256 private constant BPS_DENOMINATOR = 10_000;

    enum Side   { NONE, YES, NO }
    enum Status { OPEN, LOCKED, YES_WINS, NO_WINS, REFUNDED }

    struct Prediction {
        uint256 id;
        string  title;
        string  description;
        string  bannerUrl;
        uint256 deadline;
        Status  status;
        uint256 yesPool;
        uint256 noPool;
        uint256 totalBettors;
        uint256 createdAt;
    }

    struct Bet {
        Side    side;
        uint256 amount;
        bool    claimed;
    }

    address public treasury;
    address public resolver;
    IERC20  public immutable usdcToken;

    address public constant ADMIN_ONE        = 0x2e7497D98C8Cae22180773c92D07d96f4D42F8b6;
    address public constant ADMIN_TWO        = 0xed3eb5A8adAee1954013468b5dBB6E36Aad93cd8;
    address public constant DEFAULT_USDC     = 0x3600000000000000000000000000000000000000;
    address public constant DEFAULT_TREASURY = 0x62B5321327AD09b64Afd0815af0D0e09AB3c82B3;
    address public constant DEFAULT_RESOLVER = 0x46f8Fe82c99dc96494a88F9c9D4a2647FFBCa874;

    uint256 private nextId = 1;
    uint256 private _reentrancyStatus = 1;

    mapping(uint256 => Prediction)              public  predictions;
    mapping(uint256 => mapping(address => Bet)) private bets;
    mapping(uint256 => address[])               private bettors;
    uint256[]                                   private allIds;
    mapping(address => uint256)                 public  betCount;

    event PredictionCreated(uint256 indexed id, string title, uint256 deadline, uint256 createdAt);
    event PredictionRefunded(uint256 indexed id);
    event BettingLocked(uint256 indexed id, uint256 lockedAt);
    event BettingUnlocked(uint256 indexed id, uint256 unlockedAt);
    event DeadlineExtended(uint256 indexed id, uint256 newDeadline);
    event BetPlaced(uint256 indexed predictionId, address indexed bettor, Side side, uint256 amount);
    event WinnerDeclared(uint256 indexed predictionId, Side winningSide, uint256 winningPool, uint256 losingPool);
    event WinningsClaimed(uint256 indexed predictionId, address indexed bettor, uint256 payout, uint256 fee);
    event RefundClaimed(uint256 indexed predictionId, address indexed bettor, uint256 amount);
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);
    event ResolverUpdated(address indexed previousResolver, address indexed newResolver);

    modifier nonReentrant() {
        require(_reentrancyStatus == 1, "ReentrancyGuard: reentrant call");
        _reentrancyStatus = 2;
        _;
        _reentrancyStatus = 1;
    }

    modifier onlyAdmin() {
        require(
            msg.sender == ADMIN_ONE ||
            msg.sender == ADMIN_TWO,
            "Not admin"
        );
        _;
    }

    modifier onlyAdminOrResolver() {
        require(
            msg.sender == ADMIN_ONE ||
            msg.sender == ADMIN_TWO ||
            msg.sender == resolver,
            "Not admin or resolver"
        );
        _;
    }

    modifier predictionExists(uint256 id) {
        require(predictions[id].createdAt > 0, "Prediction not found");
        _;
    }

    constructor() {
        usdcToken = IERC20(DEFAULT_USDC);
        treasury  = DEFAULT_TREASURY;
        resolver  = DEFAULT_RESOLVER;
        emit TreasuryUpdated(address(0), DEFAULT_TREASURY);
        emit ResolverUpdated(address(0), DEFAULT_RESOLVER);
    }

    function createPrediction(
        string calldata _title,
        string calldata _description,
        string calldata _bannerUrl,
        uint256 _deadline
    ) external onlyAdmin {
        require(bytes(_title).length > 0,       "Title required");
        require(bytes(_title).length <= 120,    "Title too long");
        require(bytes(_description).length > 0, "Description required");
        require(_deadline > block.timestamp,    "Deadline must be in future");

        uint256 id = nextId++;
        predictions[id] = Prediction({
            id:           id,
            title:        _title,
            description:  _description,
            bannerUrl:    _bannerUrl,
            deadline:     _deadline,
            status:       Status.OPEN,
            yesPool:      0,
            noPool:       0,
            totalBettors: 0,
            createdAt:    block.timestamp
        });
        allIds.push(id);

        emit PredictionCreated(id, _title, _deadline, block.timestamp);
    }

    function refundPrediction(uint256 id)
        external onlyAdmin predictionExists(id)
    {
        Prediction storage p = predictions[id];
        require(
            p.status == Status.OPEN || p.status == Status.LOCKED,
            "Already settled"
        );
        p.status = Status.REFUNDED;
        emit PredictionRefunded(id);
    }

    function extendDeadline(uint256 id, uint256 newDeadline)
        external onlyAdmin predictionExists(id)
    {
        Prediction storage p = predictions[id];
        require(
            p.status == Status.OPEN || p.status == Status.LOCKED,
            "Already settled"
        );
        require(newDeadline > p.deadline,      "Must be later than current");
        require(newDeadline > block.timestamp, "Must be in the future");
        p.deadline = newDeadline;
        emit DeadlineExtended(id, newDeadline);
    }

    function lockBetting(uint256 id)
        external onlyAdminOrResolver predictionExists(id)
    {
        Prediction storage p = predictions[id];
        require(p.status == Status.OPEN, "Can only lock an open prediction");
        p.status = Status.LOCKED;
        emit BettingLocked(id, block.timestamp);
    }

    function unlockBetting(uint256 id)
        external onlyAdmin predictionExists(id)
    {
        Prediction storage p = predictions[id];
        require(p.status == Status.LOCKED, "Can only unlock a locked prediction");
        p.status = Status.OPEN;
        emit BettingUnlocked(id, block.timestamp);
    }

    function declareWinner(uint256 id, Side winningSide)
        external onlyAdmin predictionExists(id)
    {
        require(
            winningSide == Side.YES || winningSide == Side.NO,
            "Invalid side"
        );
        Prediction storage p = predictions[id];
        require(
            p.status == Status.LOCKED ||
            (p.status == Status.OPEN && block.timestamp >= p.deadline),
            "Lock betting first"
        );
        if (p.yesPool == 0 || p.noPool == 0) {
            p.status = Status.REFUNDED;
            emit PredictionRefunded(id);
            return;
        }
        if (winningSide == Side.YES) {
            p.status = Status.YES_WINS;
        } else {
            p.status = Status.NO_WINS;
        }
        emit WinnerDeclared(
            id, winningSide,
            winningSide == Side.YES ? p.yesPool : p.noPool,
            winningSide == Side.YES ? p.noPool  : p.yesPool
        );
    }

    function placeBet(uint256 id, Side side, uint256 amount)
        external nonReentrant predictionExists(id)
    {
        require(side == Side.YES || side == Side.NO,   "Invalid side");
        require(amount >= MIN_BET,                      "Below minimum 0.1 USDC");
        Prediction storage p = predictions[id];
        require(p.status == Status.OPEN,                "Prediction not open");
        require(block.timestamp < p.deadline,           "Deadline passed");
        require(
            bets[id][msg.sender].side == Side.NONE,
            "Already placed a bet"
        );

        bool received = usdcToken.transferFrom(msg.sender, address(this), amount);
        require(received, "USDC transfer failed - check approval");

        bets[id][msg.sender] = Bet({ side: side, amount: amount, claimed: false });
        bettors[id].push(msg.sender);
        p.totalBettors++;
        betCount[msg.sender]++;

        if (side == Side.YES) { p.yesPool += amount; }
        else                  { p.noPool  += amount; }

        emit BetPlaced(id, msg.sender, side, amount);
    }

    function claimWinnings(uint256 id)
        external nonReentrant predictionExists(id)
    {
        Prediction storage p = predictions[id];
        require(
            p.status == Status.YES_WINS || p.status == Status.NO_WINS,
            "Not settled yet"
        );
        Bet storage b = bets[id][msg.sender];
        require(b.side != Side.NONE, "No bet placed");
        require(!b.claimed,          "Already claimed");

        Side winningSide = p.status == Status.YES_WINS ? Side.YES : Side.NO;
        require(b.side == winningSide, "You are on the losing side");

        (uint256 grossPayout, uint256 fee, uint256 netPayout) = _computeClaim(id, msg.sender);
        require(grossPayout > 0, "Nothing to claim");

        b.claimed = true;

        bool sentUser = usdcToken.transfer(msg.sender, netPayout);
        require(sentUser, "USDC transfer failed");

        if (fee > 0) {
            bool sentTreasury = usdcToken.transfer(treasury, fee);
            require(sentTreasury, "Treasury fee transfer failed");
        }

        emit WinningsClaimed(id, msg.sender, netPayout, fee);
    }

    function claimRefund(uint256 id)
        external nonReentrant predictionExists(id)
    {
        Prediction storage p = predictions[id];
        require(p.status == Status.REFUNDED, "Not refunded");
        Bet storage b = bets[id][msg.sender];
        require(b.side != Side.NONE, "No bet placed");
        require(!b.claimed,          "Already claimed");

        uint256 amount = b.amount;
        b.claimed = true;
        bool sent = usdcToken.transfer(msg.sender, amount);
        require(sent, "USDC refund failed");

        emit RefundClaimed(id, msg.sender, amount);
    }

    function getPrediction(uint256 id)
        external view predictionExists(id)
        returns (Prediction memory)
    {
        return predictions[id];
    }

    function getUserBet(uint256 id, address user)
        external view
        returns (Side side, uint256 amount, bool claimed)
    {
        Bet storage b = bets[id][user];
        return (b.side, b.amount, b.claimed);
    }

    function isBettingLocked(uint256 id)
        external view predictionExists(id)
        returns (bool)
    {
        Prediction storage p = predictions[id];
        if (p.status != Status.OPEN) return true;
        return block.timestamp >= p.deadline;
    }

    function getAllIds() external view returns (uint256[] memory) { return allIds; }
    function totalPredictions() external view returns (uint256) { return allIds.length; }
    function getBetCount(address user) external view returns (uint256) { return betCount[user]; }

    function getBettors(uint256 id)
        external view predictionExists(id)
        returns (address[] memory)
    {
        return bettors[id];
    }

    function _computeClaim(uint256 id, address user)
        internal view
        returns (uint256 grossPayout, uint256 fee, uint256 netPayout)
    {
        Prediction storage p = predictions[id];
        if (p.status != Status.YES_WINS && p.status != Status.NO_WINS) return (0, 0, 0);
        Bet storage b = bets[id][user];
        if (b.side == Side.NONE || b.claimed) return (0, 0, 0);
        Side winningSide = p.status == Status.YES_WINS ? Side.YES : Side.NO;
        if (b.side != winningSide) return (0, 0, 0);

        uint256 winningPool = winningSide == Side.YES ? p.yesPool : p.noPool;
        if (winningPool == 0) return (0, 0, 0);
        uint256 totalPool = p.yesPool + p.noPool;

        grossPayout    = (b.amount * totalPool) / winningPool;
        uint256 profit = grossPayout > b.amount ? grossPayout - b.amount : 0;
        fee            = (profit * PROTOCOL_FEE_BPS) / BPS_DENOMINATOR;
        netPayout      = grossPayout - fee;
    }

    function getClaimableBreakdown(uint256 id, address user)
        external view predictionExists(id)
        returns (uint256 grossPayout, uint256 fee, uint256 netPayout)
    {
        return _computeClaim(id, user);
    }

    function getClaimableAmount(uint256 id, address user)
        external view predictionExists(id)
        returns (uint256)
    {
        (, , uint256 netPayout) = _computeClaim(id, user);
        return netPayout;
    }

    function setTreasury(address _treasury) external onlyAdmin {
        require(_treasury != address(0),    "Invalid treasury address");
        require(_treasury != address(this), "Treasury cannot be contract");
        address old = treasury;
        treasury = _treasury;
        emit TreasuryUpdated(old, _treasury);
    }

    function setResolver(address _resolver) external onlyAdmin {
        require(_resolver != address(0),    "Invalid resolver address");
        require(_resolver != address(this), "Resolver cannot be contract");
        address old = resolver;
        resolver = _resolver;
        emit ResolverUpdated(old, _resolver);
    }
}
