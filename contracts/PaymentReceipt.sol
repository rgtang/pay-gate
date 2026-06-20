// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * PaymentReceipt
 *
 * Lightweight on-chain audit trail for the pay-gate AI agent.
 * Deploy via Remix on Base Sepolia — this file is NOT part of the build chain.
 *
 * After deployment:
 *   1. Copy the contract address into agent/.env  →  CONTRACT_ADDRESS=0x...
 *   2. Copy it into web/.env.local  →  NEXT_PUBLIC_CONTRACT_ADDRESS=0x...
 *
 * The dashboard reads ReceiptIssued events via viem getLogs.
 */
contract PaymentReceipt {
    // ─── Events ──────────────────────────────────────────────────────────────

    /**
     * Emitted once per agent decision that results in a payment.
     *
     * @param decisionId  keccak256 of the decision payload (off-chain identifier)
     * @param payer       wallet that signed the on-chain write
     * @param memo        human-readable rationale (≤100 chars, agent-generated)
     * @param amount      payment amount in smallest token unit (or USD cents for v0)
     * @param timestamp   block.timestamp at the time of the call
     */
    event ReceiptIssued(
        bytes32 indexed decisionId,
        address indexed payer,
        string  memo,
        uint256 amount,
        uint256 timestamp
    );

    // ─── State ────────────────────────────────────────────────────────────────

    address public immutable owner;

    // Guard against duplicate receipts for the same decision
    mapping(bytes32 => bool) public issued;

    // ─── Constructor ─────────────────────────────────────────────────────────

    constructor() {
        owner = msg.sender;
    }

    // ─── Write ────────────────────────────────────────────────────────────────

    /**
     * Record a payment decision on-chain.
     * Reverts if a receipt for this decisionId was already issued.
     */
    function issueReceipt(
        bytes32 decisionId,
        string calldata memo,
        uint256 amount
    ) external {
        require(!issued[decisionId], "PaymentReceipt: already issued");
        issued[decisionId] = true;

        emit ReceiptIssued(
            decisionId,
            msg.sender,
            memo,
            amount,
            block.timestamp
        );
    }

    // ─── Read ─────────────────────────────────────────────────────────────────

    /**
     * Check whether a receipt has been issued for a given decisionId.
     * Convenience helper — the same data is available in the mapping directly.
     */
    function hasReceipt(bytes32 decisionId) external view returns (bool) {
        return issued[decisionId];
    }
}
