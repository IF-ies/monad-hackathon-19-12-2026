// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title LensChannels
/// @notice Public live streams with many paying viewers ("Twitch for the real world").
/// A broadcaster opens a stream at their location with a price per second. Each viewer joins by
/// locking a deposit and registering a throwaway session key; while video actually arrives, the
/// viewer's browser signs a cumulative receipt (ticketId, seconds) every second. The broadcaster
/// settles each ticket with the latest receipt: 90% to the broadcaster, 10% platform fee, the rest
/// refunded to the viewer. If the broadcaster never settles, the viewer reclaims the full deposit.
contract LensChannels {
    enum StreamStatus { Live, Ended }

    struct Stream {
        address broadcaster;
        StreamStatus status;
        int32 lat; // degrees * 1e6
        int32 lng; // degrees * 1e6
        uint128 ratePerSecond; // wei per viewer-second
        uint64 startedAt;
        uint64 endedAt;
        uint64 startedBlock;
        uint32 viewers; // tickets ever opened
        uint32 activeViewers; // tickets not yet settled / reclaimed
        uint64 totalSeconds; // viewer-seconds paid
        uint128 totalEarned; // paid to broadcaster
        string description;
    }

    struct Ticket {
        uint256 streamId;
        address viewer;
        address sessionKey;
        uint128 deposit;
        uint32 maxSeconds;
        uint32 seconds_;
        bool closed;
        uint64 joinedAt;
        uint64 closedBlock;
        uint128 paid; // to broadcaster
        uint128 fee;
        uint128 refunded;
    }

    uint16 public constant FEE_BPS = 1000; // 10%
    uint32 public constant SETTLE_WINDOW = 30 minutes;
    uint32 public constant MIN_SECONDS = 5;
    uint32 public constant MAX_SECONDS = 7200;

    address public owner;
    address public treasury;
    uint256 public streamCount;
    uint256 public ticketCount;
    mapping(uint256 => Stream) private streams;
    mapping(uint256 => Ticket) private tickets;
    mapping(uint256 => uint256[]) private streamTickets;
    mapping(address => uint256) public pending;
    uint256 private locked = 1;

    event StreamOpened(uint256 indexed id, address indexed broadcaster, uint128 ratePerSecond, int32 lat, int32 lng);
    event StreamEnded(uint256 indexed id);
    event ViewerJoined(uint256 indexed streamId, uint256 indexed ticketId, address indexed viewer, uint128 deposit);
    event TicketSettled(uint256 indexed streamId, uint256 indexed ticketId, uint32 seconds_, uint256 paid, uint256 fee, uint256 refund);
    event TicketReclaimed(uint256 indexed streamId, uint256 indexed ticketId, uint256 refund);
    event Withdrawn(address indexed to, uint256 amount);

    error BadInput();
    error BadStatus();
    error NotAllowed();
    error TooEarly();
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

    // ------------------------------------------------------------------ broadcaster

    function openStream(int32 lat, int32 lng, uint128 ratePerSecond, string calldata description) external returns (uint256 id) {
        if (ratePerSecond == 0 || bytes(description).length == 0 || bytes(description).length > 280) revert BadInput();
        if (lat < -90e6 || lat > 90e6 || lng < -180e6 || lng > 180e6) revert BadInput();
        id = ++streamCount;
        Stream storage s = streams[id];
        s.broadcaster = msg.sender;
        s.lat = lat;
        s.lng = lng;
        s.ratePerSecond = ratePerSecond;
        s.startedAt = uint64(block.timestamp);
        s.startedBlock = uint64(block.number);
        s.description = description;
        emit StreamOpened(id, msg.sender, ratePerSecond, lat, lng);
    }

    function endStream(uint256 id) external {
        Stream storage s = _stream(id);
        if (msg.sender != s.broadcaster) revert NotAllowed();
        if (s.status != StreamStatus.Live) revert BadStatus();
        s.status = StreamStatus.Ended;
        s.endedAt = uint64(block.timestamp);
        emit StreamEnded(id);
    }

    function settle(uint256 ticketId, uint32 seconds_, bytes calldata sig) external nonReentrant {
        _settle(ticketId, seconds_, sig);
    }

    function settleMany(uint256[] calldata ids, uint32[] calldata secs, bytes[] calldata sigs) external nonReentrant {
        if (ids.length != secs.length || ids.length != sigs.length) revert BadInput();
        for (uint256 i = 0; i < ids.length; i++) {
            // A ticket the viewer already reclaimed (or a duplicate id) is skipped instead of
            // reverting the whole batch, so one closed ticket cannot block payment for the others.
            if (_ticket(ids[i]).closed) continue;
            _settle(ids[i], secs[i], sigs[i]);
        }
    }

    // ------------------------------------------------------------------ viewer

    function join(uint256 streamId, address sessionKey) external payable returns (uint256 ticketId) {
        Stream storage s = _stream(streamId);
        if (s.status != StreamStatus.Live) revert BadStatus();
        if (sessionKey == address(0) || msg.sender == s.broadcaster) revert BadInput();
        if (msg.value > type(uint128).max) revert BadInput();
        uint256 maxSec = msg.value / s.ratePerSecond;
        if (maxSec < MIN_SECONDS || maxSec > MAX_SECONDS || msg.value % s.ratePerSecond != 0) revert BadInput();
        ticketId = ++ticketCount;
        tickets[ticketId] = Ticket({
            streamId: streamId,
            viewer: msg.sender,
            sessionKey: sessionKey,
            deposit: uint128(msg.value),
            maxSeconds: uint32(maxSec),
            seconds_: 0,
            closed: false,
            joinedAt: uint64(block.timestamp),
            closedBlock: 0,
            paid: 0,
            fee: 0,
            refunded: 0
        });
        streamTickets[streamId].push(ticketId);
        s.viewers += 1;
        s.activeViewers += 1;
        emit ViewerJoined(streamId, ticketId, msg.sender, uint128(msg.value));
    }

    /// @notice Full refund if the broadcaster did not settle in time.
    function reclaim(uint256 ticketId) external nonReentrant {
        Ticket storage t = _ticket(ticketId);
        if (msg.sender != t.viewer) revert NotAllowed();
        if (t.closed) revert BadStatus();
        Stream storage s = streams[t.streamId];
        bool timedOut = block.timestamp > uint256(t.joinedAt) + t.maxSeconds + SETTLE_WINDOW;
        bool endedLongAgo = s.status == StreamStatus.Ended && block.timestamp > uint256(s.endedAt) + SETTLE_WINDOW;
        if (!timedOut && !endedLongAgo) revert TooEarly();
        t.closed = true;
        t.closedBlock = uint64(block.number);
        t.refunded = t.deposit;
        s.activeViewers -= 1;
        _send(t.viewer, t.deposit);
        emit TicketReclaimed(t.streamId, ticketId, t.deposit);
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

    function getStream(uint256 id) external view returns (Stream memory) {
        if (id == 0 || id > streamCount) revert BadInput();
        return streams[id];
    }

    function getStreams(uint256 offset, uint256 limit) external view returns (uint256[] memory ids, Stream[] memory list) {
        uint256 n = streamCount;
        if (offset >= n) return (new uint256[](0), new Stream[](0));
        uint256 count = n - offset < limit ? n - offset : limit;
        ids = new uint256[](count);
        list = new Stream[](count);
        for (uint256 i = 0; i < count; i++) {
            ids[i] = n - offset - i;
            list[i] = streams[ids[i]];
        }
    }

    function getTicket(uint256 id) external view returns (Ticket memory) {
        if (id == 0 || id > ticketCount) revert BadInput();
        return tickets[id];
    }

    function getStreamTickets(uint256 streamId) external view returns (uint256[] memory ids, Ticket[] memory list) {
        ids = streamTickets[streamId];
        list = new Ticket[](ids.length);
        for (uint256 i = 0; i < ids.length; i++) list[i] = tickets[ids[i]];
    }

    function streamTicketCount(uint256 streamId) external view returns (uint256) {
        return streamTickets[streamId].length;
    }

    /// @notice Paged variant of getStreamTickets (oldest first). Anyone can open tickets on any
    /// stream, so the unpaged view can grow past RPC gas limits; prefer this one.
    function getStreamTicketsPage(uint256 streamId, uint256 offset, uint256 limit)
        external
        view
        returns (uint256[] memory ids, Ticket[] memory list)
    {
        uint256[] storage all = streamTickets[streamId];
        uint256 n = all.length;
        if (offset >= n) return (new uint256[](0), new Ticket[](0));
        uint256 count = n - offset < limit ? n - offset : limit;
        ids = new uint256[](count);
        list = new Ticket[](count);
        for (uint256 i = 0; i < count; i++) {
            ids[i] = all[offset + i];
            list[i] = tickets[ids[i]];
        }
    }

    function viewDigest(uint256 ticketId, uint32 seconds_) public view returns (bytes32) {
        return keccak256(abi.encode("LENS_VIEW", block.chainid, address(this), ticketId, seconds_));
    }

    // ------------------------------------------------------------------ internals

    function _settle(uint256 ticketId, uint32 seconds_, bytes calldata sig) private {
        Ticket storage t = _ticket(ticketId);
        Stream storage s = streams[t.streamId];
        if (msg.sender != s.broadcaster) revert NotAllowed();
        if (t.closed) revert BadStatus();
        if (seconds_ > t.maxSeconds) revert BadInput();
        if (seconds_ > 0 && _recover(viewDigest(ticketId, seconds_), sig) != t.sessionKey) revert BadSignature();

        uint256 spent = uint256(s.ratePerSecond) * seconds_;
        uint256 fee = (spent * FEE_BPS) / 10_000;
        uint256 paid = spent - fee;
        uint256 refund = t.deposit - spent;

        t.closed = true;
        t.seconds_ = seconds_;
        t.closedBlock = uint64(block.number);
        t.paid = uint128(paid);
        t.fee = uint128(fee);
        t.refunded = uint128(refund);
        s.activeViewers -= 1;
        s.totalSeconds += seconds_;
        s.totalEarned += uint128(paid);

        pending[treasury] += fee;
        _send(s.broadcaster, paid);
        _send(t.viewer, refund);
        emit TicketSettled(t.streamId, ticketId, seconds_, paid, fee, refund);
    }

    function _stream(uint256 id) private view returns (Stream storage) {
        if (id == 0 || id > streamCount) revert BadInput();
        return streams[id];
    }

    function _ticket(uint256 id) private view returns (Ticket storage) {
        if (id == 0 || id > ticketCount) revert BadInput();
        return tickets[id];
    }

    function _send(address to, uint256 amount) private {
        if (amount == 0) return;
        (bool ok,) = to.call{value: amount, gas: 50_000}("");
        if (!ok) pending[to] += amount;
    }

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
        address signer = ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)), v, r, s);
        if (signer == address(0)) revert BadSignature();
        return signer;
    }
}
