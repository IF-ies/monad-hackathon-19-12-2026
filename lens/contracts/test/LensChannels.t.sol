// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {LensChannels} from "../src/LensChannels.sol";

interface Vm {
    function warp(uint256) external;
    function prank(address) external;
    function deal(address, uint256) external;
    function addr(uint256) external returns (address);
    function sign(uint256, bytes32) external returns (uint8, bytes32, bytes32);
    function expectRevert(bytes4) external;
}

contract LensChannelsTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    LensChannels ch;
    address treasury = address(0x7EA5);
    address caster = address(0xCA57);
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    uint256 aPk = 0xA1;
    uint256 bPk = 0xB1;
    uint128 constant RATE = 0.001 ether;

    function setUp() public {
        ch = new LensChannels(treasury);
        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);
        vm.prank(caster);
        ch.openStream(38_720_000, 35_480_000, RATE, "Kayseri square, live");
    }

    function _sig(uint256 pk, uint256 ticket, uint32 secs) internal returns (bytes memory) {
        bytes32 d = ch.viewDigest(ticket, secs);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", d)));
        return abi.encodePacked(r, s, v);
    }

    function _join(address who, uint256 pk, uint256 secs) internal returns (uint256) {
        vm.prank(who);
        return ch.join{value: RATE * secs}(1, vm.addr(pk));
    }

    function assertEq(uint256 a, uint256 b) internal pure {
        require(a == b, "not equal");
    }

    function testTwoViewersPayBroadcaster() public {
        uint256 a = _join(alice, aPk, 60);
        uint256 b = _join(bob, bPk, 30);
        assertEq(ch.getStream(1).activeViewers, 2);
        bytes memory sa = _sig(aPk, a, 40);
        bytes memory sb = _sig(bPk, b, 30);
        uint256 aliceBefore = alice.balance;
        vm.prank(caster);
        ch.settle(a, 40, sa);
        vm.prank(caster);
        ch.settle(b, 30, sb);
        // 70 viewer-seconds * 0.001 = 0.07; 90% to caster
        assertEq(caster.balance, 0.063 ether);
        assertEq(ch.pending(treasury), 0.007 ether);
        assertEq(alice.balance - aliceBefore, 0.02 ether);
        LensChannels.Stream memory s = ch.getStream(1);
        assertEq(s.totalSeconds, 70);
        assertEq(s.activeViewers, 0);
        assertEq(s.viewers, 2);
        assertEq(address(ch).balance, 0.007 ether);
    }

    function testSettleMany() public {
        uint256 a = _join(alice, aPk, 20);
        uint256 b = _join(bob, bPk, 20);
        uint256[] memory ids = new uint256[](2);
        uint32[] memory secs = new uint32[](2);
        bytes[] memory sigs = new bytes[](2);
        ids[0] = a; ids[1] = b; secs[0] = 10; secs[1] = 0;
        sigs[0] = _sig(aPk, a, 10); sigs[1] = "";
        vm.prank(caster);
        ch.settleMany(ids, secs, sigs);
        assertEq(caster.balance, 0.009 ether);
        assertEq(ch.getTicket(b).refunded, 0.02 ether);
    }

    function testRejectsWrongSignerAndOutsiders() public {
        uint256 a = _join(alice, aPk, 20);
        bytes memory wrong = _sig(bPk, a, 10);
        vm.prank(caster);
        vm.expectRevert(LensChannels.BadSignature.selector);
        ch.settle(a, 10, wrong);
        bytes memory good = _sig(aPk, a, 10);
        vm.prank(alice);
        vm.expectRevert(LensChannels.NotAllowed.selector);
        ch.settle(a, 10, good);
        bytes memory over = _sig(aPk, a, 21);
        vm.prank(caster);
        vm.expectRevert(LensChannels.BadInput.selector);
        ch.settle(a, 21, over);
    }

    function testReclaimOnlyAfterTimeout() public {
        uint256 a = _join(alice, aPk, 20);
        vm.prank(alice);
        vm.expectRevert(LensChannels.TooEarly.selector);
        ch.reclaim(a);
        vm.warp(block.timestamp + 20 + 30 minutes + 1);
        uint256 before = alice.balance;
        vm.prank(alice);
        ch.reclaim(a);
        assertEq(alice.balance - before, 0.02 ether);
        vm.prank(caster);
        vm.expectRevert(LensChannels.BadStatus.selector);
        ch.settle(a, 0, "");
    }

    function testEndedStreamRejectsJoins() public {
        vm.prank(caster);
        ch.endStream(1);
        vm.prank(alice);
        vm.expectRevert(LensChannels.BadStatus.selector);
        ch.join{value: RATE * 10}(1, vm.addr(aPk));
    }

    function testDepositMustMatchRate() public {
        vm.prank(alice);
        vm.expectRevert(LensChannels.BadInput.selector);
        ch.join{value: RATE * 10 + 1}(1, vm.addr(aPk));
        vm.prank(alice);
        vm.expectRevert(LensChannels.BadInput.selector);
        ch.join{value: RATE * 2}(1, vm.addr(aPk));
    }
}
