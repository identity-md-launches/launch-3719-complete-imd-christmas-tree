// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {OracleV2} from "./v3/OracleV2.sol";
import {CanonicalText as Text} from "./v3/CanonicalText.sol";

/// @notice One paid ornament, one wish. All ETH outflows are pull claims.
contract ImdChristmasTreeV3 {
    uint16 public constant SLOT_COUNT = 10_000;
    uint256 public constant MAX_WISH_BYTES = 280;
    uint256 public constant deadline = 1798761600;
    uint256 public constant ROUND = 1;
    uint256 public constant BIND_WINDOW = 1 hours;
    uint16 public constant MAX_PANEL_SIZE = 100;
    /// @notice Most frozen definitions setJudgingTerms accepts. A full-size set of this many entries
    /// with a full-size question fits in one Ethereum mainnet transaction (EIP-7825 cap, 16,777,216 gas).
    uint256 public constant MAX_DEFINITIONS = 16;

    struct Ornament {
        address owner;
        uint8 kind;
        uint24 color;
        uint16 slot;
        string wish;
        uint256 wishId;
    }

    struct Wish {
        uint256 id;
        address author;
        uint16 slot;
        string wish;
    }

    struct Definition {
        string key;
        string value;
    }
    enum AttemptStatus {
        None,
        Active,
        Voided,
        Settled
    }

    struct Attempt {
        address starter;
        uint64 startedAt;
        uint64 boundAt;
        bytes16 goalId;
        AttemptStatus status;
    }

    error Unauthorized();
    error InvalidAddress();
    error Frozen();
    error InvalidConfiguration();
    error NotOpen();
    error InvalidSlot();
    error SlotTaken();
    error InvalidKind();
    error WrongPrice();
    error WishTooLong();
    error EmptyWish();
    error SettlementUnavailable();
    error InvalidAttestation();
    error InvalidWishId();
    error DuplicateWish();
    error NothingToClaim();
    error TransferFailed();
    error Reentrant();

    event JudgingTermsSet(address indexed signer, bytes32 indexed rulesHash);
    event SalesOpened();
    event OrnamentBought(
        uint16 indexed slot, address indexed buyer, uint8 kind, uint24 color, string wish, address indexed referrer
    );
    event WishSubmitted(uint256 indexed wishId, address indexed author, string wish);
    event AttemptStarted(uint256 indexed attempt, address indexed starter, bytes32 snapshot);
    event GoalBound(uint256 indexed attempt, bytes16 indexed goalId);
    event AttemptVoided(uint256 indexed attempt);
    event Settled(uint256 indexed attempt, uint256[] wishIds, uint256 amount);
    event Claimed(address indexed account, uint256 amount);

    address public immutable owner;
    address public immutable feeBeneficiary;
    bool public salesOpened;
    bool public settled;
    address public oracleSigner;
    uint16 public minPanelSize;
    uint16 public minQuorum;
    uint16 public minAgreed;
    bytes32 public rulesHash;
    string public question;
    Definition[] private definitions;

    uint256 public giftPool;
    uint256 public totalGiftContributed;
    uint256 public totalClaimable;
    mapping(address => uint256) public claimable;
    mapping(uint16 => Ornament) public ornaments;
    mapping(address => uint16[]) private ownedSlots;
    uint16[] private soldSlots;
    Wish[] private wishes;
    bytes32 public wishesHash;
    uint256 public attemptCount;
    uint256 public activeAttempt;
    mapping(uint256 => Attempt) public attempts;
    mapping(bytes16 => bool) public usedGoalIds;
    mapping(bytes32 => bool) public usedRequestIds;
    uint256[] public winningWishIds;
    bool private payingClaim;
    /// @notice The consumed oracle request for a settled or authentically failed attempt.
    mapping(uint256 => bytes32) public attemptRequestIds;

    constructor(address initialOwner) {
        if (initialOwner == address(0)) revert InvalidAddress();
        owner = initialOwner;
        feeBeneficiary = initialOwner;
    }

    modifier outsideClaim() {
        if (payingClaim) revert Reentrant();
        _;
    }

    modifier configure() {
        if (msg.sender != owner) revert Unauthorized();
        if (salesOpened) revert Frozen();
        _;
    }

    function setJudgingTerms(
        address signer,
        uint16 panel,
        uint16 quorum,
        uint16 agreed,
        string calldata questionText,
        Definition[] calldata entries
    ) external configure outsideClaim {
        if (
            signer == address(0) || signer == owner || panel < 50 || quorum < 50 || agreed < 50
                || panel > MAX_PANEL_SIZE || agreed < quorum || agreed > panel || uint256(agreed) * 2 <= panel
                || !Text.safe(questionText, 2000) || entries.length > MAX_DEFINITIONS
        ) {
            revert InvalidConfiguration();
        }
        delete definitions;
        string memory previous = "binding";
        for (uint256 i; i < entries.length; ++i) {
            Definition calldata entry = entries[i];
            if (!Text.safe(entry.key, 64) || !Text.safe(entry.value, 512) || !Text.less(previous, entry.key)) {
                revert InvalidConfiguration();
            }
            definitions.push(entry);
            previous = entry.key;
        }
        oracleSigner = signer;
        minPanelSize = panel;
        minQuorum = quorum;
        minAgreed = agreed;
        question = questionText;
        rulesHash = keccak256(abi.encode(signer, panel, quorum, agreed, questionText, entries));
        emit JudgingTermsSet(signer, rulesHash);
    }

    function judgingDefinitions() external view returns (Definition[] memory) {
        return definitions;
    }

    function openSales() external configure outsideClaim {
        if (oracleSigner == address(0) || block.timestamp >= deadline) revert InvalidConfiguration();
        salesOpened = true;
        emit SalesOpened();
    }

    function salesOpen() public view returns (bool) {
        return salesOpened && block.timestamp < deadline;
    }

    function price(uint8 kind) public pure returns (uint256) {
        if (kind == 1) return 0.001 ether;
        if (kind == 2) return 0.002 ether;
        if (kind == 3) return 0.003 ether;
        if (kind == 4) return 0.005 ether;
        if (kind == 5) return 0.008 ether;
        if (kind == 6) return 0.012 ether;
        if (kind == 7) return 0.02 ether;
        revert InvalidKind();
    }

    function prices() external pure returns (uint256[7] memory values) {
        for (uint8 i = 1; i <= 7; ++i) {
            values[i - 1] = price(i);
        }
    }

    function buy(uint16 slot, uint8 kind, uint24 color, string calldata wish, address referrer)
        external
        payable
        outsideClaim
    {
        if (!salesOpen()) revert NotOpen();
        if (slot >= SLOT_COUNT) revert InvalidSlot();
        if (ornaments[slot].owner != address(0)) revert SlotTaken();
        if (msg.value != price(kind)) revert WrongPrice();
        if (bytes(wish).length == 0) revert EmptyWish();
        if (bytes(wish).length > MAX_WISH_BYTES) revert WishTooLong();

        uint256 referral;
        if (referrer != address(0) && referrer != msg.sender && ownedSlots[referrer].length != 0) {
            referral = msg.value * 25 / 100;
            _credit(referrer, referral);
        } else {
            referrer = address(0);
        }
        uint256 founder = msg.value * 10 / 100;
        uint256 operations = msg.value * 5 / 100;
        _credit(feeBeneficiary, founder + operations);
        uint256 gift = msg.value - referral - founder - operations;
        giftPool += gift;
        totalGiftContributed += gift;

        uint256 id = wishes.length + 1;
        ornaments[slot] = Ornament(msg.sender, kind, color, slot, wish, id);
        ownedSlots[msg.sender].push(slot);
        soldSlots.push(slot);
        wishes.push(Wish(id, msg.sender, slot, wish));
        wishesHash = keccak256(abi.encode(wishesHash, id, msg.sender, slot, keccak256(bytes(wish))));
        emit OrnamentBought(slot, msg.sender, kind, color, wish, referrer);
        emit WishSubmitted(id, msg.sender, wish);
    }

    function snapshotHash() public view returns (bytes32) {
        return
            keccak256(abi.encode(block.chainid, address(this), ROUND, wishes.length, wishesHash, totalGiftContributed));
    }

    function winnerCount() public view returns (uint256) {
        return wishes.length < 10 ? wishes.length : 10;
    }

    /// @notice Reserves the single judging attempt. Only the immutable owner, who commissions and pays
    /// for the judging Goal, may reserve it: a bound attempt has no time-only expiry, so an attempt taken
    /// by a wallet with no standing could hold the whole gift pool behind a Goal nobody created.
    function startAttempt() external outsideClaim returns (uint256 n) {
        if (msg.sender != owner) revert Unauthorized();
        if (block.timestamp < deadline || wishes.length == 0 || settled || activeAttempt != 0) {
            revert SettlementUnavailable();
        }
        n = ++attemptCount;
        activeAttempt = n;
        attempts[n] = Attempt(msg.sender, uint64(block.timestamp), 0, bytes16(0), AttemptStatus.Active);
        emit AttemptStarted(n, msg.sender, snapshotHash());
    }

    function bindGoal(bytes16 goalId) external outsideClaim {
        Attempt storage a = attempts[activeAttempt];
        if (activeAttempt == 0 || a.starter != msg.sender) revert Unauthorized();
        if (
            a.goalId != bytes16(0) || goalId == bytes16(0) || usedGoalIds[goalId]
                || block.timestamp >= uint256(a.startedAt) + BIND_WINDOW
        ) revert SettlementUnavailable();
        a.goalId = goalId;
        a.boundAt = uint64(block.timestamp);
        usedGoalIds[goalId] = true;
        emit GoalBound(activeAttempt, goalId);
    }

    /// @notice Releases an expired reservation that never bound a Goal.
    function voidExpiredAttempt() external outsideClaim {
        Attempt storage a = attempts[activeAttempt];
        if (activeAttempt == 0 || a.goalId != bytes16(0) || block.timestamp < uint256(a.startedAt) + BIND_WINDOW) {
            revert SettlementUnavailable();
        }
        _voidAttempt();
    }

    function _voidAttempt() private {
        attempts[activeAttempt].status = AttemptStatus.Voided;
        emit AttemptVoided(activeAttempt);
        activeAttempt = 0;
    }

    function binding() public view returns (string memory) {
        Attempt storage a = attempts[activeAttempt];
        if (activeAttempt == 0 || a.goalId == bytes16(0)) revert SettlementUnavailable();
        return string.concat(
            "contract=",
            Text.hexLower(abi.encodePacked(address(this))),
            ";chain=",
            Text.decimal(block.chainid),
            ";round=1;attempt=",
            Text.decimal(activeAttempt),
            ";start=",
            Text.decimal(a.startedAt),
            ";bind=",
            Text.decimal(a.boundAt),
            ";goal=",
            Text.hexLower(abi.encodePacked(a.goalId)),
            ";snapshot=",
            Text.hexLower(abi.encodePacked(snapshotHash())),
            ";rules=",
            Text.hexLower(abi.encodePacked(rulesHash)),
            ";wishes=",
            Text.decimal(wishes.length),
            ";k=",
            Text.decimal(winnerCount())
        );
    }

    function questionDocument(uint64 fromBlock, uint64 toBlock) public view returns (string memory) {
        if (fromBlock > toBlock) revert InvalidAttestation();
        string memory defs = string.concat('{"binding":"', binding(), '"');
        for (uint256 i; i < definitions.length; ++i) {
            defs = string.concat(defs, ',"', definitions[i].key, '":"', definitions[i].value, '"');
        }
        return string.concat(
            '{"answerType":"bytes32[]","chainId":',
            Text.decimal(block.chainid),
            ',"definitions":',
            defs,
            '},"evidence":"panel","head":',
            Text.decimal(winnerCount()),
            ',"question":"',
            question,
            '","v":1,"window":{"fromBlock":',
            Text.decimal(fromBlock),
            ',"toBlock":',
            Text.decimal(toBlock),
            "}}"
        );
    }

    function attestationDigest(OracleV2.OracleAttestation calldata a) external view returns (bytes32) {
        return OracleV2.digest(a, block.chainid, address(this));
    }

    /// @notice Settles a signed verdict or records a signed terminal failure for the active Goal.
    function settle(OracleV2.OracleAttestation calldata a, bytes calldata signature) external outsideClaim {
        Attempt storage job = attempts[activeAttempt];
        if (activeAttempt == 0 || job.goalId == bytes16(0) || settled) revert SettlementUnavailable();
        if (
            a.chainId != block.chainid || a.answerType != 5 || a.requestId == bytes32(0) || usedRequestIds[a.requestId]
                || a.issuedAt < job.boundAt || a.issuedAt > block.timestamp || block.timestamp > a.expiresAt
                || a.panelSize < minPanelSize || a.quorum < minQuorum || a.agreed < minAgreed
                || a.panelSize > MAX_PANEL_SIZE || a.agreed < a.quorum || a.agreed > a.panelSize
                // The panel and quorum are the request's, which anyone can buy for this contract: more than
                // half of the attested panel must have given the signed answer, whatever its size.
                || uint256(a.agreed) * 2 <= a.panelSize || a.fromBlock > a.toBlock || a.toBlock >= block.number
                || a.questionHash != keccak256(bytes(questionDocument(a.fromBlock, a.toBlock)))
                || OracleV2.recover(OracleV2.digest(a, block.chainid, address(this)), signature) != oracleSigner
        ) {
            revert InvalidAttestation();
        }

        uint256 k = winnerCount();
        if (
            a.answer.length != 64 + 32 * k || uint256(bytes32(a.answer[:32])) != 32
                || uint256(bytes32(a.answer[32:64])) != k
        ) revert InvalidAttestation();
        bytes32[] memory answer = abi.decode(a.answer, (bytes32[]));
        usedRequestIds[a.requestId] = true;
        attemptRequestIds[activeAttempt] = a.requestId;
        bool allVoid = true;
        for (uint256 i; i < k; ++i) {
            if (answer[i] != bytes32(type(uint256).max)) allVoid = false;
        }
        if (allVoid) {
            _voidAttempt();
            return;
        }

        uint256[] memory ids = new uint256[](k);
        for (uint256 i; i < k; ++i) {
            uint256 id = uint256(answer[i]);
            if (id == 0 || id > wishes.length) revert InvalidWishId();
            // Sort while checking duplicates; remainder favors the smallest IDs.
            uint256 j = i;
            while (j > 0 && ids[j - 1] > id) {
                ids[j] = ids[j - 1];
                --j;
            }
            if (j > 0 && ids[j - 1] == id) revert DuplicateWish();
            ids[j] = id;
        }

        uint256 amount = giftPool;
        giftPool = 0;
        settled = true;
        job.status = AttemptStatus.Settled;
        uint256 n = activeAttempt;
        activeAttempt = 0;
        winningWishIds = ids;
        for (uint256 i; i < k; ++i) {
            _credit(wishes[ids[i] - 1].author, amount / k + (i < amount % k ? 1 : 0));
        }
        emit Settled(n, ids, amount);
    }

    function _credit(address account, uint256 amount) private {
        claimable[account] += amount;
        totalClaimable += amount;
    }

    function claim() external outsideClaim {
        uint256 amount = claimable[msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        totalClaimable -= amount;
        emit Claimed(msg.sender, amount);
        payingClaim = true;
        (bool success,) = payable(msg.sender).call{value: amount}("");
        payingClaim = false;
        if (!success) revert TransferFailed();
    }

    function ornamentCount() external view returns (uint256) {
        return soldSlots.length;
    }

    function wishCount() external view returns (uint256) {
        return wishes.length;
    }

    function slotsOf(address account) external view returns (uint16[] memory) {
        return ownedSlots[account];
    }

    function winners() external view returns (uint256[] memory) {
        return winningWishIds;
    }

    function wishById(uint256 id) external view returns (Wish memory) {
        if (id == 0 || id > wishes.length) revert InvalidWishId();
        return wishes[id - 1];
    }

    function ornamentsPage(uint256 start, uint256 count) external view returns (Ornament[] memory page) {
        uint256 length = _pageLength(soldSlots.length, start, count);
        page = new Ornament[](length);
        for (uint256 i; i < length; ++i) {
            page[i] = ornaments[soldSlots[start + i]];
        }
    }

    function wishesPage(uint256 start, uint256 count) external view returns (Wish[] memory page) {
        uint256 length = _pageLength(wishes.length, start, count);
        page = new Wish[](length);
        for (uint256 i; i < length; ++i) {
            page[i] = wishes[start + i];
        }
    }

    function _pageLength(uint256 size, uint256 start, uint256 count) private pure returns (uint256) {
        if (start >= size) return 0;
        uint256 available = size - start;
        return count < available ? count : available;
    }
}
