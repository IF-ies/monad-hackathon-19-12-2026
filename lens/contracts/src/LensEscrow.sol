// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title LensEscrow
/// @notice Escrow for on-demand real-world views (live video by the second, or a photo).
/// Live sessions are paid with off-chain streaming receipts: the requester's browser holds a
/// throwaway "session key" registered at task creation and signs a cumulative receipt
/// (taskId, seconds) every second while video is actually arriving. One on-chain settlement
/// pays the provider for the receipted seconds, takes the 10% platform fee and refunds the rest.
contract LensEscrow {
    enum Kind { Live, Photo }
    enum Status { Open, Accepted, Live, Submitted, Completed, Cancelled, Expired }

    struct Task {
        address requester;
        address provider;
        address sessionKey;
        Kind kind;
        Status status;
        int32 lat; // degrees * 1e6
        int32 lng; // degrees * 1e6
        uint32 maxDuration; // seconds (live)
        uint32 usedSeconds; // seconds paid (live)
        uint128 ratePerSecond; // wei per second (live)
        uint128 budget; // wei locked
        uint128 providerPaid;
        uint128 feePaid;
        uint128 refunded;
        uint64 createdAt;
        uint64 acceptDeadline;
        uint64 acceptedAt;
        uint64 startedAt;
        uint64 endedAt; // settlement time, or photo submission time
        uint64 photoBlock; // block holding the PhotoSubmitted event
        uint64 createdBlock; // block holding TaskCreated (funding tx)
        uint64 acceptedBlock; // block holding TaskAccepted
        uint64 closedBlock; // block holding TaskSettled / TaskCancelled / TaskExpired
        string description;
    }

    uint16 public constant FEE_BPS = 1000; // 10%
    uint32 public constant SETTLE_WINDOW = 30 minutes; // after max duration, provider must settle
    uint32 public constant PHOTO_WINDOW = 1 hours; // provider must submit / requester must review
    uint32 public constant CLAIM_WINDOW = 5 minutes; // provider may answer a requester-initiated settle
    uint256 public constant MAX_PHOTO_BYTES = 96_000;

    address public owner;
    address public treasury;
    uint256 public taskCount;
    mapping(uint256 => Task) private tasks;
    mapping(address => uint256) public pending; // pull-payment fallback + platform fees

    uint256 private locked = 1;

    event TaskCreated(uint256 indexed id, address indexed requester, Kind kind, uint256 budget, int32 lat, int32 lng);
    event TaskAccepted(uint256 indexed id, address indexed provider);
    event SessionStarted(uint256 indexed id, uint64 startedAt);
    /// @notice Requester asked to end a live task. The provider can settle with a higher receipt
    /// until `at + CLAIM_WINDOW`; afterwards the requester (or anyone via expireTask) finalizes.
    event SettleRequested(uint256 indexed id, uint32 seconds_, uint64 at);
    event TaskSettled(uint256 indexed id, uint32 seconds_, uint256 providerAmount, uint256 fee, uint256 refund);
    event PhotoSubmitted(uint256 indexed id, address indexed provider, bytes photo, string note);
    event TaskCancelled(uint256 indexed id, uint256 refund);
    event TaskExpired(uint256 indexed id, uint256 refund);
    event Withdrawn(address indexed to, uint256 amount);

    error BadInput();
    error BadStatus();
    error NotAllowed();
    error TooEarly();
    error TooLate();
    error BadSignature();
    error TransferFailed();

    modifier nonReentrant() {
        if (locked != 1) revert NotAllowed();
        locked = 2;
        _;
        locked = 1;
    }

    constructor(address treasury_) {
        owner = msg.sender;
        treasury = treasury_ == address(0) ? msg.sender : treasury_;
    }

    // ------------------------------------------------------------------ create / accept

    function createTask(
        Kind kind,
        int32 lat,
        int32 lng,
        uint128 ratePerSecond,
        uint32 maxDuration,
        uint32 acceptWindow,
        address sessionKey,
        string calldata description
    ) external payable returns (uint256 id) {
        uint256 len = bytes(description).length;
        if (len == 0 || len > 280) revert BadInput();
        if (lat < -90_000_000 || lat > 90_000_000 || lng < -180_000_000 || lng > 180_000_000) revert BadInput();
        if (acceptWindow < 60 || acceptWindow > 7 days) revert BadInput();
        if (msg.value == 0 || msg.value > type(uint128).max) revert BadInput();

        if (kind == Kind.Live) {
            if (ratePerSecond == 0 || maxDuration < 5 || maxDuration > 3600) revert BadInput();
            if (sessionKey == address(0)) revert BadInput();
            if (uint256(ratePerSecond) * maxDuration != msg.value) revert BadInput();
        } else {
            ratePerSecond = 0;
            maxDuration = 0;
        }

        id = ++taskCount;
        Task storage t = tasks[id];
        t.requester = msg.sender;
        t.sessionKey = sessionKey;
        t.kind = kind;
        t.status = Status.Open;
        t.lat = lat;
        t.lng = lng;
        t.maxDuration = maxDuration;
        t.ratePerSecond = ratePerSecond;
        t.budget = uint128(msg.value);
        t.createdAt = uint64(block.timestamp);
        t.acceptDeadline = uint64(block.timestamp + acceptWindow);
        t.description = description;
        t.createdBlock = uint64(block.number);

        emit TaskCreated(id, msg.sender, kind, msg.value, lat, lng);
    }

    function acceptTask(uint256 id) external {
        Task storage t = _task(id);
        if (t.status != Status.Open) revert BadStatus();
        if (block.timestamp > t.acceptDeadline) revert TooLate();
        if (msg.sender == t.requester) revert NotAllowed();
        t.provider = msg.sender;
        t.status = Status.Accepted;
        t.acceptedAt = uint64(block.timestamp);
        t.acceptedBlock = uint64(block.number);
        emit TaskAccepted(id, msg.sender);
    }

    // ------------------------------------------------------------------ live sessions

    /// @notice Records on-chain that video started. Needs the requester session key's
    /// signature, so a provider cannot claim a start the viewer never saw.
    function startSession(uint256 id, bytes calldata sig) external {
        Task storage t = _task(id);
        if (t.kind != Kind.Live || t.status != Status.Accepted || t.endedAt != 0) revert BadStatus();
        if (_recover(startDigest(id), sig) != t.sessionKey) revert BadSignature();
        t.status = Status.Live;
        t.startedAt = uint64(block.timestamp);
        emit SessionStarted(id, t.startedAt);
    }

    /// @notice Settles a live task with a receipt signed by the requester's session key.
    /// Provider: settles immediately, paid for max(receipt, any pending requester claim).
    /// Requester: the first call only records a claim. The requester holds the session key, so a
    /// requester-supplied receipt proves nothing and could undercut receipts already handed to the
    /// provider (e.g. settle at 0 after a full stream). The provider can answer with a higher
    /// receipt within CLAIM_WINDOW; afterwards the requester (or anyone via expireTask) finalizes
    /// at the claimed seconds. Pays provider 90%, platform 10%, refunds the rest.
    function settleSession(uint256 id, uint32 seconds_, bytes calldata sig) external nonReentrant {
        Task storage t = _task(id);
        if (t.kind != Kind.Live) revert BadStatus();
        if (t.status != Status.Accepted && t.status != Status.Live) revert BadStatus();
        if (msg.sender != t.provider && msg.sender != t.requester) revert NotAllowed();
        if (seconds_ > t.maxDuration) revert BadInput();
        if (seconds_ > 0 && _recover(receiptDigest(id, seconds_), sig) != t.sessionKey) revert BadSignature();

        bool claimed = t.endedAt != 0;
        if (msg.sender == t.requester) {
            if (!claimed) {
                t.usedSeconds = seconds_;
                t.endedAt = uint64(block.timestamp);
                emit SettleRequested(id, seconds_, t.endedAt);
                return;
            }
            if (block.timestamp <= uint256(t.endedAt) + CLAIM_WINDOW) revert TooEarly();
        }
        _finalizeLive(id, t, claimed && t.usedSeconds > seconds_ ? t.usedSeconds : seconds_);
    }

    function _finalizeLive(uint256 id, Task storage t, uint32 seconds_) private {
        uint256 spent = uint256(t.ratePerSecond) * seconds_;
        uint256 fee = (spent * FEE_BPS) / 10_000;
        uint256 providerAmount = spent - fee;
        uint256 refund = t.budget - spent;

        t.status = Status.Completed;
        t.usedSeconds = seconds_;
        t.endedAt = uint64(block.timestamp);
        t.closedBlock = uint64(block.number);
        t.providerPaid = uint128(providerAmount);
        t.feePaid = uint128(fee);
        t.refunded = uint128(refund);

        pending[treasury] += fee;
        _send(t.provider, providerAmount);
        _send(t.requester, refund);
        emit TaskSettled(id, seconds_, providerAmount, fee, refund);
    }

    // ------------------------------------------------------------------ photo tasks

    function submitPhoto(uint256 id, bytes calldata photo, string calldata note) external {
        Task storage t = _task(id);
        if (t.kind != Kind.Photo || t.status != Status.Accepted) revert BadStatus();
        if (msg.sender != t.provider) revert NotAllowed();
        if (photo.length == 0 || photo.length > MAX_PHOTO_BYTES || bytes(note).length > 280) revert BadInput();
        t.status = Status.Submitted;
        t.endedAt = uint64(block.timestamp);
        t.photoBlock = uint64(block.number);
        emit PhotoSubmitted(id, msg.sender, photo, note);
    }

    function approvePhoto(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (t.status != Status.Submitted) revert BadStatus();
        if (msg.sender != t.requester) revert NotAllowed();
        _payPhoto(id, t);
    }

    /// @notice If the requester never reviews, the provider can claim after the review window.
    function claimPhoto(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (t.status != Status.Submitted) revert BadStatus();
        if (msg.sender != t.provider) revert NotAllowed();
        if (block.timestamp <= t.endedAt + PHOTO_WINDOW) revert TooEarly();
        _payPhoto(id, t);
    }

    function _payPhoto(uint256 id, Task storage t) private {
        uint256 fee = (uint256(t.budget) * FEE_BPS) / 10_000;
        uint256 providerAmount = t.budget - fee;
        t.status = Status.Completed;
        t.closedBlock = uint64(block.number);
        t.providerPaid = uint128(providerAmount);
        t.feePaid = uint128(fee);
        pending[treasury] += fee;
        _send(t.provider, providerAmount);
        emit TaskSettled(id, 0, providerAmount, fee, 0);
    }

    // ------------------------------------------------------------------ cancel / expire / withdraw

    function cancelTask(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (t.status != Status.Open) revert BadStatus();
        if (msg.sender != t.requester) revert NotAllowed();
        t.status = Status.Cancelled;
        t.refunded = t.budget;
        t.endedAt = uint64(block.timestamp);
        t.closedBlock = uint64(block.number);
        _send(t.requester, t.budget);
        emit TaskCancelled(id, t.budget);
    }

    /// @notice Anyone can recover funds for the requester once a task timed out:
    /// never accepted, or accepted but never settled / never delivered.
    function expireTask(uint256 id) external nonReentrant {
        Task storage t = _task(id);
        if (t.status == Status.Open) {
            if (block.timestamp <= t.acceptDeadline) revert TooEarly();
        } else if (t.kind == Kind.Live && (t.status == Status.Accepted || t.status == Status.Live)) {
            if (t.endedAt != 0) {
                // requester claim pending: once the provider's answer window passed, finalize at the claim
                if (block.timestamp <= uint256(t.endedAt) + CLAIM_WINDOW) revert TooEarly();
                _finalizeLive(id, t, t.usedSeconds);
                return;
            }
            // the settle window runs from when video actually started (if it did)
            uint256 base = t.startedAt > t.acceptedAt ? t.startedAt : t.acceptedAt;
            if (block.timestamp <= base + t.maxDuration + SETTLE_WINDOW) revert TooEarly();
        } else if (t.status == Status.Accepted) {
            if (block.timestamp <= uint256(t.acceptedAt) + PHOTO_WINDOW) revert TooEarly();
        } else {
            revert BadStatus();
        }
        t.status = Status.Expired;
        t.refunded = t.budget;
        t.endedAt = uint64(block.timestamp);
        t.closedBlock = uint64(block.number);
        _send(t.requester, t.budget);
        emit TaskExpired(id, t.budget);
    }

    function withdraw() external nonReentrant {
        uint256 amount = pending[msg.sender];
        if (amount == 0) revert BadInput();
        pending[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
        emit Withdrawn(msg.sender, amount);
    }

    function setTreasury(address treasury_) external {
        if (msg.sender != owner || treasury_ == address(0)) revert NotAllowed();
        treasury = treasury_;
    }

    // ------------------------------------------------------------------ views

    function getTask(uint256 id) external view returns (Task memory) {
        return _taskView(id);
    }

    /// @notice Newest-first page of tasks. offset 0 = newest.
    function getTasks(uint256 offset, uint256 limit) external view returns (uint256[] memory ids, Task[] memory list) {
        uint256 n = taskCount;
        if (offset >= n) return (new uint256[](0), new Task[](0));
        uint256 count = n - offset < limit ? n - offset : limit;
        ids = new uint256[](count);
        list = new Task[](count);
        for (uint256 i = 0; i < count; i++) {
            uint256 id = n - offset - i;
            ids[i] = id;
            list[i] = tasks[id];
        }
    }

    function receiptDigest(uint256 id, uint32 seconds_) public view returns (bytes32) {
        return keccak256(abi.encode("LENS_RECEIPT", block.chainid, address(this), id, seconds_));
    }

    function startDigest(uint256 id) public view returns (bytes32) {
        return keccak256(abi.encode("LENS_START", block.chainid, address(this), id));
    }

    // ------------------------------------------------------------------ internals

    function _task(uint256 id) private view returns (Task storage t) {
        if (id == 0 || id > taskCount) revert BadInput();
        t = tasks[id];
    }

    function _taskView(uint256 id) private view returns (Task memory) {
        if (id == 0 || id > taskCount) revert BadInput();
        return tasks[id];
    }

    function _send(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount, gas: 50_000}("");
        if (!ok) pending[to] += amount;
    }

    /// @dev EIP-191 personal_sign recovery over a 32-byte digest.
    function _recover(bytes32 digest, bytes calldata sig) private pure returns (address) {
        if (sig.length != 65) revert BadSignature();
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := calldataload(sig.offset)
            s := calldataload(add(sig.offset, 32))
            v := byte(0, calldataload(add(sig.offset, 64)))
        }
        if (v < 27) v += 27;
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) revert BadSignature();
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        address signer = ecrecover(h, v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }
}
