// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LensEscrow} from "../src/LensEscrow.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function deal(address, uint256) external;
    function addr(uint256) external returns (address);
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
    function expectRevert(bytes4) external;
}

contract LensEscrowTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    LensEscrow esc;
    address treasury = address(0x7EA5);
    address requester = address(0xA11CE);
    address provider = address(0xB0B);
    uint256 sessionPk = 0x5E55;
    address sessionKey;

    uint128 constant RATE = 0.001 ether;

    function setUp() public {
        esc = new LensEscrow(treasury);
        sessionKey = vm.addr(sessionPk);
        vm.deal(requester, 10 ether);
        vm.deal(provider, 1 ether);
    }

    function _sig(bytes32 digest) internal returns (bytes memory) {
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessionPk, h);
        return abi.encodePacked(r, s, v);
    }

    function _createLive() internal returns (uint256 id) {
        vm.prank(requester);
        id = esc.createTask{value: 0.03 ether}(
            LensEscrow.Kind.Live, 38720000, 35480000, RATE, 30, 600, sessionKey, "Snow on the slopes?"
        );
    }

    function _eq(uint256 a, uint256 b) internal pure {
        require(a == b, "not equal");
    }

    function test_liveFlowSettlesSplitAndRefund() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        esc.startSession(id, _sig(esc.startDigest(id)));

        uint256 pBefore = provider.balance;
        uint256 rBefore = requester.balance;
        bytes memory sig20 = _sig(esc.receiptDigest(id, 20));
        vm.prank(provider);
        esc.settleSession(id, 20, sig20);

        _eq(provider.balance - pBefore, 0.018 ether);
        _eq(requester.balance - rBefore, 0.010 ether);
        _eq(esc.pending(treasury), 0.002 ether);
        LensEscrow.Task memory t = esc.getTask(id);
        require(t.status == LensEscrow.Status.Completed);
        _eq(t.usedSeconds, 20);

        // cannot be paid twice
        vm.prank(provider);
        vm.expectRevert(LensEscrow.BadStatus.selector);
        esc.settleSession(id, 20, sig20);

        // treasury withdraws the fee
        vm.prank(treasury);
        esc.withdraw();
        _eq(treasury.balance, 0.002 ether);
    }

    function test_requesterCanSettleEarly() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes memory sig7 = _sig(esc.receiptDigest(id, 7));
        vm.prank(requester);
        esc.settleSession(id, 7, sig7); // records a claim only
        require(esc.getTask(id).status == LensEscrow.Status.Accepted);
        vm.prank(requester);
        vm.expectRevert(LensEscrow.TooEarly.selector);
        esc.settleSession(id, 7, sig7);
        vm.warp(block.timestamp + 5 minutes + 1);
        vm.prank(requester);
        esc.settleSession(id, 7, sig7);
        _eq(esc.getTask(id).providerPaid, 0.0063 ether);
    }

    /// Before the fix a requester could settle at 0 seconds after a full stream and take
    /// the whole budget back, although the provider held a receipt for 30 seconds.
    function test_requesterCannotUndercutProviderReceipt() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        esc.startSession(id, _sig(esc.startDigest(id)));
        bytes memory sig30 = _sig(esc.receiptDigest(id, 30));
        vm.prank(requester);
        esc.settleSession(id, 0, "");
        uint256 pBefore = provider.balance;
        vm.prank(provider);
        esc.settleSession(id, 30, sig30);
        _eq(provider.balance - pBefore, 0.027 ether);
        _eq(esc.getTask(id).usedSeconds, 30);
    }

    function test_providerPaidAtLeastRequesterClaim() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes memory sig20 = _sig(esc.receiptDigest(id, 20));
        vm.prank(requester);
        esc.settleSession(id, 20, sig20);
        bytes memory sig10 = _sig(esc.receiptDigest(id, 10));
        vm.prank(provider);
        esc.settleSession(id, 10, sig10);
        _eq(esc.getTask(id).usedSeconds, 20);
        _eq(esc.getTask(id).providerPaid, 0.018 ether);
    }

    function test_expireFinalizesPendingClaim() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes memory sig10 = _sig(esc.receiptDigest(id, 10));
        vm.prank(requester);
        esc.settleSession(id, 10, sig10);
        vm.expectRevert(LensEscrow.TooEarly.selector);
        esc.expireTask(id);
        vm.warp(block.timestamp + 5 minutes + 1);
        uint256 rBefore = requester.balance;
        esc.expireTask(id);
        LensEscrow.Task memory t = esc.getTask(id);
        require(t.status == LensEscrow.Status.Completed);
        _eq(t.providerPaid, 0.009 ether);
        _eq(requester.balance - rBefore, 0.02 ether);
        _eq(address(esc).balance, 0.001 ether);
    }

    /// The live settle window counts from the on-chain start, not from acceptance.
    function test_expireWindowRunsFromStart() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        vm.warp(block.timestamp + 20 minutes);
        esc.startSession(id, _sig(esc.startDigest(id)));
        vm.warp(block.timestamp + 30 + 15 minutes);
        vm.expectRevert(LensEscrow.TooEarly.selector);
        esc.expireTask(id);
        bytes memory sig30 = _sig(esc.receiptDigest(id, 30));
        vm.prank(provider);
        esc.settleSession(id, 30, sig30);
    }

    function test_malleableAndBadVRejected() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", esc.receiptDigest(id, 10)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(sessionPk, h);
        uint256 n = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141;
        bytes memory flipped = abi.encodePacked(r, bytes32(n - uint256(s)), v == 27 ? uint8(28) : uint8(27));
        vm.prank(provider);
        vm.expectRevert(LensEscrow.BadSignature.selector);
        esc.settleSession(id, 10, flipped);
        vm.prank(provider);
        vm.expectRevert(LensEscrow.BadSignature.selector);
        esc.settleSession(id, 10, abi.encodePacked(r, s, uint8(29)));
        // receipt for another task does not verify
        uint256 id2 = _createLive();
        vm.prank(provider);
        esc.acceptTask(id2);
        bytes memory sigOther = _sig(esc.receiptDigest(id2, 10));
        vm.prank(provider);
        vm.expectRevert(LensEscrow.BadSignature.selector);
        esc.settleSession(id, 10, sigOther);
    }

    function test_forgedReceiptRejected() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes32 h = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", esc.receiptDigest(id, 30)));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(0xBAD, h);
        vm.prank(provider);
        vm.expectRevert(LensEscrow.BadSignature.selector);
        esc.settleSession(id, 30, abi.encodePacked(r, s, v));
    }

    function test_cannotExceedBudget() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes memory sig = _sig(esc.receiptDigest(id, 31));
        vm.prank(provider);
        vm.expectRevert(LensEscrow.BadInput.selector);
        esc.settleSession(id, 31, sig);
    }

    function test_strangerCannotSettle() public {
        uint256 id = _createLive();
        vm.prank(provider);
        esc.acceptTask(id);
        bytes memory sig = _sig(esc.receiptDigest(id, 10));
        vm.prank(address(0xBEEF));
        vm.expectRevert(LensEscrow.NotAllowed.selector);
        esc.settleSession(id, 10, sig);
    }

    function test_budgetMustMatchRate() public {
        vm.prank(requester);
        vm.expectRevert(LensEscrow.BadInput.selector);
        esc.createTask{value: 0.02 ether}(LensEscrow.Kind.Live, 0, 0, RATE, 30, 600, sessionKey, "x");
    }

    function test_cancelAndExpireRefund() public {
        uint256 id = _createLive();
        uint256 before = requester.balance;
        vm.prank(requester);
        esc.cancelTask(id);
        _eq(requester.balance - before, 0.03 ether);

        uint256 id2 = _createLive();
        vm.expectRevert(LensEscrow.TooEarly.selector);
        esc.expireTask(id2);
        vm.warp(block.timestamp + 601);
        before = requester.balance;
        esc.expireTask(id2);
        _eq(requester.balance - before, 0.03 ether);

        // accepted but never settled
        uint256 id3 = _createLive();
        vm.prank(provider);
        esc.acceptTask(id3);
        vm.warp(block.timestamp + 30 + 30 minutes + 1);
        esc.expireTask(id3);
        require(esc.getTask(id3).status == LensEscrow.Status.Expired);
    }

    function test_photoFlow() public {
        vm.prank(requester);
        uint256 id = esc.createTask{value: 0.01 ether}(
            LensEscrow.Kind.Photo, 1, 1, 0, 0, 600, address(0), "Menu board photo"
        );
        vm.prank(provider);
        esc.acceptTask(id);
        vm.prank(provider);
        esc.submitPhoto(id, hex"ffd8ffe0", "Here it is");
        uint256 before = provider.balance;
        vm.prank(requester);
        esc.approvePhoto(id);
        _eq(provider.balance - before, 0.009 ether);
        _eq(esc.pending(treasury), 0.001 ether);
    }

    function test_getTasksNewestFirst() public {
        _createLive();
        _createLive();
        (uint256[] memory ids,) = esc.getTasks(0, 10);
        _eq(ids.length, 2);
        _eq(ids[0], 2);
    }
}
